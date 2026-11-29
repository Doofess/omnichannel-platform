package dev.omni.pilot.members

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.model.Gender
import dev.omni.pilot.api.model.HomeAddress
import dev.omni.pilot.api.model.HomeAddressInput
import dev.omni.pilot.api.model.Locality
import dev.omni.pilot.api.model.RecoveryBody
import dev.omni.pilot.api.model.StaffRow
import dev.omni.pilot.api.model.StaffRowState
import dev.omni.pilot.api.model.UpdateMemberDetailsBody
import dev.omni.pilot.api.model.UpdateMemberNamesBody
import dev.omni.pilot.api.model.UpdateStaffDetailsBody
import dev.omni.pilot.api.model.UpdateStaffNamesBody
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.recoverAccount
import dev.omni.pilot.api.updateMemberDetails
import dev.omni.pilot.api.updateMemberNames
import dev.omni.pilot.api.updateStaffDetails
import dev.omni.pilot.api.updateStaffNames
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.onboarding.readPhoneField
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.ui.AddressDraft
import dev.omni.pilot.ui.ConfirmedWrite
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.NamePart
import dev.omni.pilot.ui.NameParts
import dev.omni.pilot.ui.NamePartsCheck
import dev.omni.pilot.ui.NamePartsDraft
import dev.omni.pilot.ui.NamesNeed
import dev.omni.pilot.ui.PageNotReloaded
import dev.omni.pilot.ui.PersonDetails
import dev.omni.pilot.ui.addressChanged
import dev.omni.pilot.ui.addressErrors
import dev.omni.pilot.ui.birthDateFromIso
import dev.omni.pilot.ui.birthDateToIso
import dev.omni.pilot.ui.checkNameParts
import dev.omni.pilot.ui.splitFullName
import dev.omni.pilot.ui.toDraft
import dev.omni.pilot.ui.toValues
import dev.omni.pilot.ui.phoneForEditing
import java.time.Instant
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** Whose details the window edits: a member (page) or a staff row (staff list). */
sealed interface NamesSubject {
    val id: String
    val displayName: String
    val nameHe: String?
    val nameEn: String?

    /** The stored first and last name of each language (Hebrew, English), from the response's parts; an answer without parts is split from the full name. */
    val stored: Pair<NameParts, NameParts>
    val gender: String?
    val birthDate: String?
    val version: Int

    /** The start date in the chain (`YYYY-MM-DD`); only a staff row has one. */
    val startedOn: String? get() = null

    /** The person's email and home address; only a staff row (the card of another person) carries them. */
    val email: String? get() = null
    val homeAddress: HomeAddress? get() = null

    /** The person's number as E.164 and whether they were added and never signed in; only a staff row carries them. */
    val phone: String? get() = null
    val invited: Boolean get() = false

    data class Member(val member: dev.omni.pilot.api.model.Member) : NamesSubject {
        override val id get() = member.id
        override val displayName get() = member.display_name
        override val nameHe get() = member.name_he
        override val nameEn get() = member.name_en
        override val stored get() = storedParts(member.first_name_he, member.last_name_he, member.name_he) to storedParts(member.first_name_en, member.last_name_en, member.name_en)
        override val gender get() = member.gender
        override val birthDate get() = member.birth_date
        override val version get() = member.version
    }

    data class Staff(val row: StaffRow) : NamesSubject {
        override val id get() = row.staff_id
        override val displayName get() = row.display_name
        override val nameHe get() = row.name_he
        override val nameEn get() = row.name_en
        override val stored get() = storedParts(row.first_name_he, row.last_name_he, row.name_he) to storedParts(row.first_name_en, row.last_name_en, row.name_en)
        override val gender get() = row.gender
        override val birthDate get() = row.birth_date
        override val version get() = row.version
        override val startedOn get() = row.started_on
        override val email get() = row.email
        override val homeAddress get() = row.home_address
        override val phone get() = row.phone_e164
        override val invited get() = row.state == StaffRowState.INVITED
    }
}

private fun storedParts(first: String?, last: String?, full: String?): NameParts =
    if (first == null && last == null) splitFullName(full) else NameParts(first, last)

/**
 * What the details window holds. [names] are the four typed parts and [nameErrors] the `names.*` key under a part, [missing] says the names were emptied to
 * nothing, [gender] is the chosen wire value (null: none), [birthDate] the typed `DD/MM/YYYY` text and [birthError] a
 * `details.birthDateInvalid` key. [error] is an errorRef (an API code such as `NAME_INVALID` or `VERSION_CONFLICT`) shown
 * as a banner.
 */
data class EditNamesState(
    val names: NamePartsDraft = NamePartsDraft(),
    val gender: String? = null,
    val birthDate: String = "",
    val nameErrors: Map<NamePart, String> = emptyMap(),
    val missing: Boolean = false,
    val birthError: String? = null,
    val startedOn: String = "",
    val startedError: String? = null,
    val busy: Boolean = false,
    val error: String? = null,
    /** The email and the home address of another person's staff card (S06, D512d); a member and a person's own card have none. */
    val email: String = "",
    val emailError: String? = null,
    val address: AddressDraft = AddressDraft.Empty,
    /** [addressErrors]: the wire name of the field (`city_code`, `street`, `house_number`) to its `details.required` key. */
    val addressErrors: Map<String, String> = emptyMap(),
    /** The number of the staff card (S07, D513): the typed text, an errorRef shown by the field, and whether the ID-check question is open. */
    val phone: String = "",
    val phoneError: String? = null,
    val askId: Boolean = false,
)

/**
 * Staff with `members.edit_names` (or `staff.admin` on a staff row) edit a person's names, gender and birth date in one
 * confirm (L16, D467; port of the desktop `EditNamesDialog`). The names go first, and only when they changed, to the names
 * endpoint; then gender and birth date, only when one changed, to the details endpoint with the version the names call
 * answered (the person's own version when there was no names call), under the key `<key>:details`. A member has no email and no
 * home address: only the person changes those about themselves.
 *
 * The same form and the same save serve the staff card's edit mode (S06, D512). With [contact] (another person's staff card) the
 * form also holds the email and the home address, sent in the details call only when they changed; an emptied address is sent as
 * an explicit null (it clears), an emptied email is refused (`details.required`). [localities] is the list the city text is
 * resolved against. [savedNote] replaces the member window's success note. [onRefused] runs after any refusal that is not a
 * `VERSION_CONFLICT` (the staff list reads the person again, so a names step that was saved is not sent twice); a member's
 * window has none.
 *
 * The four name parts start from the stored parts; an emptied part is sent as null, and a part that is unchanged is not checked
 * again (a stored one-word name stays while its language is untouched, and a person registered without a name can still get a gender). Pressing the chosen gender again
 * clears it, and a cleared field is sent as an explicit null. Nothing changed closes the window without a call.
 *
 * [subject] reads the page's or the list's current copy of the person (null: it is gone and the window closes), so after a
 * `VERSION_CONFLICT` [onConflict] reloads it (true: fresh data arrived), the typed input stays, and the next press sends the
 * reloaded version under a new key. Each field remembers the value it opened with: when the person is read again, [follow] moves
 * every field whose input still holds that value to the newly stored one (the input shows it; a field nobody typed is never sent
 * back over someone else's change), and a typed field keeps its text. [prepare] runs it first, and the staff screen runs it on
 * every list read. [onDone] runs after a good write (the staff list reads again; the member page is told through
 * [MemberChanges]). [clock] is epoch milliseconds, read in Asia/Jerusalem for "the birth date is not in the future".
 */
class EditNamesModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val scope: CoroutineScope,
    private val subject: () -> NamesSubject?,
    onConflict: suspend () -> Boolean,
    private val onDone: suspend () -> Unit = {},
    newKey: () -> String = ::newIdempotencyKey,
    private val clock: () -> Long = System::currentTimeMillis,
    private val contact: Boolean = false,
    private val localities: () -> List<Locality>? = { null },
    private val lang: Lang = Lang.he,
    private val savedNote: String? = null,
    private val onRefused: suspend () -> Unit = {},
    phoneEdit: Boolean = false,
) {
    private val first: NamesSubject? = subject()
    private val id: String = first?.id.orEmpty()
    private val isMember: Boolean = first is NamesSubject.Member

    /** True when the form holds the number as an input (another person's staff card, the viewer may change numbers); a member never has one. */
    val phoneEditable: Boolean = phoneEdit && !isMember

    /**
     * What each field of the form held when the window opened or when [follow] last moved it: the input's own text for every field
     * but the start date, whose [startedOn] is the ISO date its text is measured against (a reload does not change what the field
     * is measured against until [follow] has moved the field too).
     */
    private data class Opened(
        val names: NamePartsDraft, val gender: String?, val birthDate: String, val startedOnText: String, val startedOn: String?,
        val email: String, val address: AddressDraft, val phone: String,
    )

    private fun openedOf(p: NamesSubject?) = Opened(
        names = p?.stored.let { NamePartsDraft(it?.first?.first.orEmpty(), it?.first?.last.orEmpty(), it?.second?.first.orEmpty(), it?.second?.last.orEmpty()) },
        gender = p?.gender?.takeIf { it in PersonDetails.GENDERS },
        birthDate = birthDateFromIso(p?.birthDate), startedOnText = birthDateFromIso(p?.startedOn), startedOn = p?.startedOn,
        email = if (contact) p?.email.orEmpty() else "", address = if (contact) p?.homeAddress.toDraft(lang) else AddressDraft.Empty,
        phone = if (phoneEditable) p?.phone?.let(::phoneForEditing).orEmpty() else "",
    )

    private val followLock = Any()

    @Volatile private var opened: Opened = openedOf(first)
    /** A staff subject has a start date field (S04, D510); a member has none. */
    val isStaff: Boolean get() = !isMember

    private val _state = MutableStateFlow(
        opened.let {
            EditNamesState(
                names = it.names, gender = it.gender, birthDate = it.birthDate, startedOn = it.startedOnText,
                email = it.email, address = it.address, phone = it.phone,
            )
        },
    )
    val state: StateFlow<EditNamesState> = _state.asStateFlow()

    private val finished = AtomicBoolean(false)

    /** The details part: each of the last three is null when it did not change, and then the body has no such key at all. */
    private data class Details(val gender: String?, val birth: String?, val startedOn: String?, val email: String?, val address: HomeAddressInput?, val clearAddress: Boolean)

    /** What one confirm sends: the names part and the details part, each null when it did not change (both null: nothing to send). */
    private class Edit(val names: NamePartsCheck?, val details: Details?, val version: Int, val phone: PhoneStep? = null) {
        val empty: Boolean get() = names == null && details == null && phone == null
    }

    /** The number part of one confirm: the new E.164 number and whether the ID check was ticked (false only for a person added and never signed in). */
    private class PhoneStep(val e164: String, val idChecked: Boolean)

    /** Set while the phone call of a confirm runs, so a refusal is shown by the phone field and not in the banner above Save. */
    @Volatile private var phoneStepRunning = false

    /** The server answered `ID_CHECK_REQUIRED` to a call sent without the tick: the question opens once the list was read again. */
    @Volatile private var idCheckNeeded = false

    /** Once the server said an account is involved, the question is asked whatever the row says, until the number is saved. */
    @Volatile private var forceQuestion = false

    /** The tick was given for the confirm that follows; any edit or a closed question takes it back. */
    @Volatile private var idConfirmed = false

    private val write = ConfirmedWrite<Edit>(
        scope,
        prepare = ::prepare,
        send = { edit, key -> sendEdit(edit, key) },
        onSuccess = { edit ->
            finished.set(true)
            if (!edit.empty) {
                if (isMember) MemberChanges.changed(id)
                if (edit.phone != null) {
                    forceQuestion = false
                    Feedback.show(K.RECOVERY_DONE, mapOf("name" to displayName))
                } else {
                    Feedback.show(savedNote ?: if (edit.details != null) K.FEEDBACK_SAVED else K.FEEDBACK_NAMES)
                }
                try {
                    onDone()
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    // Whoever listens shows its own failure on its next read.
                }
            }
        },
        onError = { e ->
            idConfirmed = false
            val asked = phoneStepRunning && idCheckNeeded
            idCheckNeeded = false
            // The ID check is asked, not an error; every other refusal of the number is shown by the phone field, the rest above Save.
            when {
                asked -> forceQuestion = true
                phoneStepRunning -> _state.update { it.copy(phoneError = errorRef(e)) }
                else -> _state.update { it.copy(error = errorRef(e)) }
            }
            if (e !is PageNotReloaded && (e as? ApiProblem)?.code != VERSION_CONFLICT) {
                try {
                    onRefused()
                } catch (c: CancellationException) {
                    throw c
                } catch (_: Exception) {
                    // The list shows its own failure; the typed input stays.
                }
            }
            if (asked) _state.update { it.copy(askId = true) }
        },
        reload = if (isMember) reloadAndAnnounce(id, onConflict) else onConflict,
        onBusy = { busy ->
            if (busy) phoneStepRunning = false
            _state.update { if (busy) it.copy(busy = true, error = null, phoneError = null) else it.copy(busy = false) }
        },
        newKey = newKey,
    )

    /** The names call, then the details call with the version the names call answered. */
    private suspend fun sendEdit(edit: Edit, key: String) {
        phoneStepRunning = false
        idCheckNeeded = false
        var version = edit.version
        edit.names?.let { n ->
            version = if (isMember) {
                api.updateMemberNames(
                    acting.branchId, acting.role, id,
                    UpdateMemberNamesBody(
                        expected_member_version = version, first_name_he = n.he.first, last_name_he = n.he.last,
                        first_name_en = n.en.first, last_name_en = n.en.last,
                    ),
                    Mutation(key),
                ).version
            } else {
                api.updateStaffNames(
                    acting.branchId, acting.role, id,
                    UpdateStaffNamesBody(
                        expected_version = version, first_name_he = n.he.first, last_name_he = n.he.last,
                        first_name_en = n.en.first, last_name_en = n.en.last,
                    ),
                    Mutation(key),
                ).version
            }
            // The names are saved even if the details call fails: the page reads them now.
            if (isMember) MemberChanges.changed(id)
        }
        edit.details?.let { d ->
            val g = d.gender?.let { w -> Gender.entries.first { it.name == w } }
            val detailsKey = Mutation("$key:details")
            if (isMember) {
                api.updateMemberDetails(acting.branchId, acting.role, id, UpdateMemberDetailsBody(g, d.birth, version), detailsKey)
            } else {
                api.updateStaffDetails(
                    acting.branchId, acting.role, id,
                    UpdateStaffDetailsBody(g, d.birth, version, d.startedOn, d.email, d.address), detailsKey, clearAddress = d.clearAddress,
                )
            }
        }
        // The number goes last: it signs the person out and it is the call most likely to be refused (S07).
        edit.phone?.let { p ->
            phoneStepRunning = true
            try {
                api.recoverAccount(
                    acting.branchId, acting.role,
                    RecoveryBody(member_id = null, staff_id = id, new_phone_e164 = p.e164, id_checked = p.idChecked, reason = STAFF_CARD_REASON),
                    Mutation("$key:phone"),
                )
            } catch (e: ApiProblem) {
                if (e.code == ID_CHECK_REQUIRED && !p.idChecked) idCheckNeeded = true
                throw e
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

    /**
     * The person was read again: every field whose input still holds what it opened with moves to the newly stored value (so the
     * input shows it and an untouched field is never sent back over someone else's change), and the stored values become the ones
     * the fields opened with. A field the viewer typed keeps the typed text. Safe to call again and again; [prepare] calls it first,
     * and the staff screen calls it whenever the list is read again. A person who is gone changes nothing.
     */
    fun follow() {
        follow(subject() ?: return)
    }

    private fun follow(current: NamesSubject) = synchronized(followLock) {
        val was = opened
        val now = openedOf(current)
        if (now == was) return@synchronized
        _state.update { s ->
            s.copy(
                names = NamePart.entries.fold(s.names) { d, p -> if (s.names[p] == was.names[p]) d.with(p, now.names[p]) else d },
                gender = if (s.gender == was.gender) now.gender else s.gender,
                birthDate = if (s.birthDate == was.birthDate) now.birthDate else s.birthDate,
                startedOn = if (s.startedOn == was.startedOnText) now.startedOnText else s.startedOn,
                email = if (s.email == was.email) now.email else s.email,
                address = if (s.address == was.address) now.address else s.address,
                phone = if (s.phone == was.phone) now.phone else s.phone,
            )
        }
        opened = now
    }

    /** As [submit], but waits for the outcome. True once it is written (or nothing needed writing). */
    suspend fun confirm(): Boolean = write.confirm()

    private fun edit(change: (EditNamesState) -> EditNamesState) {
        idConfirmed = false
        _state.update(change)
        write.inputsChanged()
    }

    /** Types into one name part (cut to 50); the error under that part goes away. */
    fun setName(part: NamePart, text: String) = edit { it.copy(names = it.names.typed(part, text), nameErrors = it.nameErrors - part, missing = false) }

    /** Picks the gender; picking the chosen one again clears it. A value that is not one of the four is ignored. */
    fun setGender(value: String) {
        if (value !in PersonDetails.GENDERS) return
        edit { it.copy(gender = if (it.gender == value) null else value) }
    }

    fun setBirthDate(typed: String) = edit { it.copy(birthDate = typed, birthError = null) }

    fun setStartedOn(typed: String) = edit { it.copy(startedOn = typed, startedError = null) }

    fun setEmail(text: String) = edit { it.copy(email = text.take(PersonDetails.EMAIL_MAX + 1), emailError = null) }

    fun setAddress(draft: AddressDraft) = edit { it.copy(address = draft, addressErrors = emptyMap()) }

    fun setPhone(text: String) = edit { it.copy(phone = text.take(PHONE_CHARS), phoneError = null) }

    /** The ID-check question was ticked and confirmed: it closes and the save goes on with `id_checked` true (a press that is still out is waited for). */
    fun confirmIdChecked() {
        idConfirmed = true
        _state.update { it.copy(askId = false) }
        scope.launch {
            write.busy.first { !it }
            write.submit()
        }
    }

    /** The ID-check question was closed without an answer: nothing is sent and the typed input stays. */
    fun dismissQuestion() {
        idConfirmed = false
        _state.update { it.copy(askId = false) }
    }

    private fun today(): String = Instant.ofEpochMilli(clock()).atZone(JerusalemTime.ZONE).toLocalDate().toString()

    /**
     * What the typed input holds against [current], the copy the page or list read last. Both [isDirty] and [prepare] read it, so
     * "something changed" means the same to Save's enabled state and to the write. After [follow] every field that was not typed
     * holds the stored value, so a difference is the viewer's own. The start date is measured against the date the form opened
     * with (or [follow] last moved it to), not the reloaded subject.
     */
    private inner class Measure(val current: NamesSubject, val s: EditNamesState) {
        val storedHe = current.stored.first
        val storedEn = current.stored.second
        val namesChanged = s.names.firstHe.trim() != storedHe.first.orEmpty().trim() || s.names.lastHe.trim() != storedHe.last.orEmpty().trim() ||
            s.names.firstEn.trim() != storedEn.first.orEmpty().trim() || s.names.lastEn.trim() != storedEn.last.orEmpty().trim()

        val birthTyped = s.birthDate.trim()
        val birthIso = if (birthTyped.isEmpty()) null else birthDateToIso(birthTyped)
        val birthChanged = if (birthTyped.isEmpty()) current.birthDate != null else birthIso == null || birthIso != current.birthDate

        // The start date (staff only): untouched is left out of the write; a date that was set cannot be emptied; the apps never send null.
        val startedTyped = s.startedOn.trim()
        val startedIso = if (startedTyped.isEmpty()) null else birthDateToIso(startedTyped)
        private val openedStartedOn = opened.startedOn
        val startedChanged = !isMember && (if (startedTyped.isEmpty()) openedStartedOn != null else startedIso == null || startedIso != openedStartedOn)

        val genderChanged = s.gender != current.gender?.takeIf { it in PersonDetails.GENDERS }

        val email = s.email.trim()
        val emailChanged = contact && email != current.email.orEmpty()
        val storedAddress = current.homeAddress.toValues()
        val addressChanged = contact && addressChanged(s.address, storedAddress)

        // The number is compared as E.164: the same number typed with spaces, dashes or as 05X is not a change; one that is not a number is.
        val phoneTyped = s.phone.trim()
        val phoneE164 = if (phoneTyped.isEmpty()) null else readPhoneField(phoneTyped, current.phone)
        val phoneChanged = phoneEditable && (if (phoneTyped.isEmpty()) !current.phone.isNullOrEmpty() else phoneE164 == null || phoneE164 != current.phone)

        val dirty get() = namesChanged || genderChanged || birthChanged || startedChanged || emailChanged || addressChanged || phoneChanged
    }

    /** True when something typed differs from the stored values of [current] (the person as the list read them last). */
    fun isDirty(s: EditNamesState = _state.value, current: NamesSubject? = subject()): Boolean = current != null && Measure(current, s).dirty

    /** What to send, or null when something is wrong (the red lines show) or the write is done. */
    private fun prepare(): Edit? {
        if (finished.get()) return null
        val current = subject() ?: return null
        // Untouched fields take the values stored now, so nothing the viewer did not type is sent back over someone else's change.
        follow(current)
        val s = _state.value
        val m = Measure(current, s)

        val names = checkNameParts(s.names, m.storedHe, m.storedEn, NamesNeed.One)
        val birthBad = m.birthChanged && m.birthTyped.isNotEmpty() && (m.birthIso == null || !PersonDetails.isBirthDate(m.birthIso, today()))
        val startedError = when {
            !m.startedChanged -> null
            m.startedTyped.isEmpty() -> K.STAFF_STARTED_ON_MISSING
            m.startedIso == null || !PersonDetails.isStartDate(m.startedIso, today()) -> K.STAFF_STARTED_ON_INVALID
            else -> null
        }
        // The email and the home address (another person's card): city text typed and not picked is resolved when it names one city exactly.
        val resolved = if (contact) s.address.withExactCity(localities()) else s.address
        val resolvedChanged = contact && addressChanged(resolved, m.storedAddress)
        val emailError = when {
            !m.emailChanged -> null
            m.email.isEmpty() -> K.DETAILS_REQUIRED
            !PersonDetails.isEmail(m.email) -> K.DETAILS_EMAIL_INVALID
            else -> null
        }
        val addressFound = if (resolvedChanged) addressErrors(resolved, m.storedAddress) else emptyMap()

        val namesBad = m.namesChanged && !names.ok
        val phoneBad = m.phoneChanged && m.phoneE164 == null
        if (namesBad || birthBad || startedError != null || emailError != null || addressFound.isNotEmpty() || phoneBad) {
            _state.update {
                it.copy(
                    nameErrors = if (namesBad) NamePart.entries.mapNotNull { p -> names.errorKey(p)?.let { k -> p to k } }.toMap() else it.nameErrors,
                    missing = namesBad && names.missing, birthError = if (birthBad) K.DETAILS_BIRTH_DATE_INVALID else null,
                    startedError = startedError, emailError = emailError, addressErrors = addressFound, address = resolved,
                    phoneError = if (phoneBad) PHONE_INVALID else null,
                )
            }
            return null
        }

        // A changed number of a person who has an account (the server decides; the row's state says) is asked about first, with the ID tick.
        val phoneStep = if (m.phoneChanged) {
            val tick = !current.invited || forceQuestion
            if (tick && !idConfirmed) {
                _state.update { it.copy(askId = true) }
                return null
            }
            PhoneStep(m.phoneE164!!, idChecked = tick)
        } else {
            null
        }

        val detailsChanged = m.genderChanged || m.birthChanged || m.startedChanged || m.emailChanged || resolvedChanged
        val addressBody = if (resolvedChanged) resolved.body() else null
        return Edit(
            names = if (m.namesChanged) names else null,
            details = if (detailsChanged) {
                Details(
                    s.gender, m.birthIso, if (m.startedChanged) m.startedIso else null, if (m.emailChanged) m.email else null,
                    addressBody, clearAddress = resolvedChanged && addressBody == null,
                )
            } else {
                null
            },
            version = current.version,
            phone = phoneStep,
        )
    }

    private companion object {
        const val VERSION_CONFLICT = "VERSION_CONFLICT"
        const val ID_CHECK_REQUIRED = "ID_CHECK_REQUIRED"
        const val PHONE_INVALID = "PHONE_INVALID"
        const val PHONE_CHARS = 20

        /** The fixed reason the staff card sends; the manager types none (S07). */
        const val STAFF_CARD_REASON = "staff_card"
    }
}
