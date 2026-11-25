package dev.omni.pilot.members

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.model.Gender
import dev.omni.pilot.api.model.StaffRow
import dev.omni.pilot.api.model.UpdateMemberDetailsBody
import dev.omni.pilot.api.model.UpdateMemberNamesBody
import dev.omni.pilot.api.model.UpdateStaffDetailsBody
import dev.omni.pilot.api.model.UpdateStaffNamesBody
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.updateMemberDetails
import dev.omni.pilot.api.updateMemberNames
import dev.omni.pilot.api.updateStaffDetails
import dev.omni.pilot.api.updateStaffNames
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.ConfirmedWrite
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.NAME_MAX
import dev.omni.pilot.ui.PersonDetails
import dev.omni.pilot.ui.birthDateFromIso
import dev.omni.pilot.ui.birthDateToIso
import dev.omni.pilot.ui.checkNames
import java.time.Instant
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** Whose details the window edits: a member (page) or a staff row (staff list). */
sealed interface NamesSubject {
    val id: String
    val displayName: String
    val nameHe: String?
    val nameEn: String?
    val gender: String?
    val birthDate: String?
    val version: Int

    /** The start date in the chain (`YYYY-MM-DD`); only a staff row has one. */
    val startedOn: String? get() = null

    data class Member(val member: dev.omni.pilot.api.model.Member) : NamesSubject {
        override val id get() = member.id
        override val displayName get() = member.display_name
        override val nameHe get() = member.name_he
        override val nameEn get() = member.name_en
        override val gender get() = member.gender
        override val birthDate get() = member.birth_date
        override val version get() = member.version
    }

    data class Staff(val row: StaffRow) : NamesSubject {
        override val id get() = row.staff_id
        override val displayName get() = row.display_name
        override val nameHe get() = row.name_he
        override val nameEn get() = row.name_en
        override val gender get() = row.gender
        override val birthDate get() = row.birth_date
        override val version get() = row.version
        override val startedOn get() = row.started_on
    }
}

/**
 * What the details window holds. [heError] and [enError] are `names.*Letters` keys, [missing] says the names were emptied to
 * nothing, [gender] is the chosen wire value (null: none), [birthDate] the typed `DD/MM/YYYY` text and [birthError] a
 * `details.birthDateInvalid` key. [error] is an errorRef (an API code such as `NAME_INVALID` or `VERSION_CONFLICT`) shown
 * as a banner.
 */
data class EditNamesState(
    val nameHe: String = "",
    val nameEn: String = "",
    val gender: String? = null,
    val birthDate: String = "",
    val heError: String? = null,
    val enError: String? = null,
    val missing: Boolean = false,
    val birthError: String? = null,
    val startedOn: String = "",
    val startedError: String? = null,
    val busy: Boolean = false,
    val error: String? = null,
)

/**
 * Staff with `members.edit_names` (or `staff.admin` on a staff row) edit a person's names, gender and birth date in one
 * confirm (L16, D467; port of the desktop `EditNamesDialog`). The names go first, and only when they changed, to the names
 * endpoint; then gender and birth date, only when one changed, to the details endpoint with the version the names call
 * answered (the person's own version when there was no names call), under the key `<key>:details`. There is no email and no
 * home address: only the person changes those about themselves.
 *
 * Both name fields start from the stored names; an emptied field is sent as null, and a name that is unchanged is not checked
 * again (a legacy name stays, and a person registered without a name can still get a gender). Pressing the chosen gender again
 * clears it, and a cleared field is sent as an explicit null. Nothing changed closes the window without a call.
 *
 * [subject] reads the page's or the list's current copy of the person (null: it is gone and the window closes), so after a
 * `VERSION_CONFLICT` [onConflict] reloads it (true: fresh data arrived), the input stays, and the next press sends the reloaded
 * version under a new key. [onDone] runs after a good write (the staff list reads again; the member page is told through
 * [MemberChanges]). [clock] is epoch milliseconds, read in Asia/Jerusalem for "the birth date is not in the future".
 */
class EditNamesModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    private val subject: () -> NamesSubject?,
    onConflict: suspend () -> Boolean,
    private val onDone: suspend () -> Unit = {},
    newKey: () -> String = ::newIdempotencyKey,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private val first: NamesSubject? = subject()
    private val id: String = first?.id.orEmpty()
    private val isMember: Boolean = first is NamesSubject.Member

    /** The start date the window opened with: what the field's text is measured against, whatever a reload brings. */
    private val openedStartedOn: String? = first?.startedOn

    /** A staff subject has a start date field (S04, D510); a member has none. */
    val isStaff: Boolean get() = !isMember

    private val _state = MutableStateFlow(
        EditNamesState(
            nameHe = first?.nameHe.orEmpty(), nameEn = first?.nameEn.orEmpty(),
            gender = first?.gender?.takeIf { it in PersonDetails.GENDERS },
            birthDate = birthDateFromIso(first?.birthDate), startedOn = birthDateFromIso(first?.startedOn),
        ),
    )
    val state: StateFlow<EditNamesState> = _state.asStateFlow()

    private val finished = AtomicBoolean(false)

    /** The details part: [startedOn] is null when the date did not change, and then the body has no `started_on` key at all. */
    private data class Details(val gender: String?, val birth: String?, val startedOn: String?)

    /** What one confirm sends: the names part and the details part, each null when it did not change (both null: nothing to send). */
    private class Edit(val names: Pair<String?, String?>?, val details: Details?, val version: Int) {
        val empty: Boolean get() = names == null && details == null
    }

    private val write = ConfirmedWrite<Edit>(
        scope,
        prepare = ::prepare,
        send = { edit, key -> sendEdit(edit, key) },
        onSuccess = { edit ->
            finished.set(true)
            if (!edit.empty) {
                if (isMember) MemberChanges.changed(id)
                Feedback.show(if (edit.details != null) K.FEEDBACK_SAVED else K.FEEDBACK_NAMES)
                try {
                    onDone()
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    // Whoever listens shows its own failure on its next read.
                }
            }
        },
        onError = { e -> _state.update { it.copy(error = errorRef(e)) } },
        reload = if (isMember) reloadAndAnnounce(id, onConflict) else onConflict,
        onBusy = { busy -> _state.update { if (busy) it.copy(busy = true, error = null) else it.copy(busy = false) } },
        newKey = newKey,
    )

    /** The names call, then the details call with the version the names call answered. */
    private suspend fun sendEdit(edit: Edit, key: String) {
        var version = edit.version
        edit.names?.let { (he, en) ->
            version = if (isMember) {
                api.updateMemberNames(acting.branchId, acting.role, id, UpdateMemberNamesBody(he, en, version), Mutation(key)).version
            } else {
                api.updateStaffNames(acting.branchId, acting.role, id, UpdateStaffNamesBody(he, en, version), Mutation(key)).version
            }
            // The names are saved even if the details call fails: the page reads them now.
            if (isMember) MemberChanges.changed(id)
        }
        edit.details?.let { (gender, birth, startedOn) ->
            val g = gender?.let { w -> Gender.entries.first { it.name == w } }
            val detailsKey = Mutation("$key:details")
            if (isMember) {
                api.updateMemberDetails(acting.branchId, acting.role, id, UpdateMemberDetailsBody(g, birth, version), detailsKey)
            } else {
                api.updateStaffDetails(acting.branchId, acting.role, id, UpdateStaffDetailsBody(g, birth, version, startedOn), detailsKey)
            }
        }
    }

    /** True once the write is done; the window closes from it. */
    val done: StateFlow<Boolean> get() = write.done

    /** True once the page or list no longer has the person: the window closes. */
    val gone: Boolean get() = subject() == null

    /** The shown name of the person, for the title. */
    val displayName: String get() = (subject() ?: first)?.displayName.orEmpty()

    /** Checks the input and starts the write on the app scope, so it is announced even if the window has gone. */
    fun submit() = write.submit()

    /** As [submit], but waits for the outcome. True once it is written (or nothing needed writing). */
    suspend fun confirm(): Boolean = write.confirm()

    private fun edit(change: (EditNamesState) -> EditNamesState) {
        _state.update(change)
        write.inputsChanged()
    }

    fun setNameHe(text: String) = edit { it.copy(nameHe = text.take(NAME_MAX), heError = null, missing = false) }

    fun setNameEn(text: String) = edit { it.copy(nameEn = text.take(NAME_MAX), enError = null, missing = false) }

    /** Picks the gender; picking the chosen one again clears it. A value that is not one of the four is ignored. */
    fun setGender(value: String) {
        if (value !in PersonDetails.GENDERS) return
        edit { it.copy(gender = if (it.gender == value) null else value) }
    }

    fun setBirthDate(typed: String) = edit { it.copy(birthDate = typed, birthError = null) }

    fun setStartedOn(typed: String) = edit { it.copy(startedOn = typed, startedError = null) }

    private fun today(): String = Instant.ofEpochMilli(clock()).atZone(JerusalemTime.ZONE).toLocalDate().toString()

    /** What to send, or null when something is wrong (the red lines show) or the write is done. */
    private fun prepare(): Edit? {
        if (finished.get()) return null
        val current = subject() ?: return null
        val s = _state.value

        val storedHe = current.nameHe.orEmpty().trim()
        val storedEn = current.nameEn.orEmpty().trim()
        val namesChanged = s.nameHe.trim() != storedHe || s.nameEn.trim() != storedEn
        val names = checkNames(s.nameHe, s.nameEn, current.nameHe, current.nameEn)

        val typed = s.birthDate.trim()
        val birthIso = if (typed.isEmpty()) null else birthDateToIso(typed)
        val birthChanged = if (typed.isEmpty()) current.birthDate != null else birthIso == null || birthIso != current.birthDate
        val birthBad = birthChanged && typed.isNotEmpty() && (birthIso == null || !PersonDetails.isBirthDate(birthIso, today()))

        // The start date (staff only): untouched is left out of the write; a date that was set cannot be emptied; the apps never send null.
        val startedTyped = s.startedOn.trim()
        val startedIso = if (startedTyped.isEmpty()) null else birthDateToIso(startedTyped)
        // Measured against the date the window opened with, not the reloaded subject: after a VERSION_CONFLICT the field still holds the opening text.
        val startedChanged = !isMember && (if (startedTyped.isEmpty()) openedStartedOn != null else startedIso == null || startedIso != openedStartedOn)
        val startedError = when {
            !startedChanged -> null
            startedTyped.isEmpty() -> K.STAFF_STARTED_ON_MISSING
            startedIso == null || !PersonDetails.isStartDate(startedIso, today()) -> K.STAFF_STARTED_ON_INVALID
            else -> null
        }

        val namesBad = namesChanged && !names.ok
        if (namesBad || birthBad || startedError != null) {
            _state.update {
                it.copy(
                    heError = if (namesBad) names.heError else it.heError, enError = if (namesBad) names.enError else it.enError,
                    missing = namesBad && names.missing, birthError = if (birthBad) K.DETAILS_BIRTH_DATE_INVALID else null,
                    startedError = startedError,
                )
            }
            return null
        }

        val storedGender = current.gender?.takeIf { it in PersonDetails.GENDERS }
        val detailsChanged = s.gender != storedGender || birthChanged || startedChanged
        return Edit(
            names = if (namesChanged) names.nameHe to names.nameEn else null,
            details = if (detailsChanged) Details(s.gender, birthIso, if (startedChanged) startedIso else null) else null,
            version = current.version,
        )
    }
}
