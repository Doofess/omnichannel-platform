package dev.omni.pilot.members

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.model.StaffRow
import dev.omni.pilot.api.model.UpdateMemberNamesBody
import dev.omni.pilot.api.model.UpdateStaffNamesBody
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.updateMemberNames
import dev.omni.pilot.api.updateStaffNames
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.ConfirmedWrite
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.NAME_MAX
import dev.omni.pilot.ui.checkNames
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** Whose names the window edits: a member (page) or a staff row (staff list). */
sealed interface NamesSubject {
    val id: String
    val displayName: String
    val nameHe: String?
    val nameEn: String?
    val version: Int

    data class Member(val member: dev.omni.pilot.api.model.Member) : NamesSubject {
        override val id get() = member.id
        override val displayName get() = member.display_name
        override val nameHe get() = member.name_he
        override val nameEn get() = member.name_en
        override val version get() = member.version
    }

    data class Staff(val row: StaffRow) : NamesSubject {
        override val id get() = row.staff_id
        override val displayName get() = row.display_name
        override val nameHe get() = row.name_he
        override val nameEn get() = row.name_en
        override val version get() = row.version
    }
}

/**
 * What the names window holds. [heError] and [enError] are `names.*Letters` keys, [missing] says both fields are empty, and
 * [error] is an errorRef (an API code such as `NAME_INVALID` or `VERSION_CONFLICT`) shown as a banner.
 */
data class EditNamesState(
    val nameHe: String = "",
    val nameEn: String = "",
    val heError: String? = null,
    val enError: String? = null,
    val missing: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
)

/**
 * Staff with `members.edit_names` (or `staff.admin` on a staff row) edit a person's Hebrew and English names (L16). Both fields
 * start from the stored names; an emptied field is sent as null, and a name that is unchanged is not checked again (a legacy
 * name stays). [subject] reads the page's or the list's current copy of the person (null: it is gone and the window closes),
 * so after a `VERSION_CONFLICT` [onConflict] reloads it (true: fresh data arrived), the input stays, and the next press sends
 * the reloaded version under a new key. [onDone] runs after a good write (the staff list reads again; the member page is told
 * through [MemberChanges]).
 */
class EditNamesModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    private val subject: () -> NamesSubject?,
    onConflict: suspend () -> Boolean,
    private val onDone: suspend () -> Unit = {},
    newKey: () -> String = ::newIdempotencyKey,
) {
    private val first: NamesSubject? = subject()
    private val id: String = first?.id.orEmpty()
    private val isMember: Boolean = first is NamesSubject.Member

    private val _state = MutableStateFlow(EditNamesState(nameHe = first?.nameHe.orEmpty(), nameEn = first?.nameEn.orEmpty()))
    val state: StateFlow<EditNamesState> = _state.asStateFlow()

    private val finished = AtomicBoolean(false)

    private sealed interface Body {
        data class OfMember(val body: UpdateMemberNamesBody) : Body
        data class OfStaff(val body: UpdateStaffNamesBody) : Body
    }

    private val write = ConfirmedWrite<Body>(
        scope,
        prepare = ::prepare,
        send = { body, key ->
            when (body) {
                is Body.OfMember -> api.updateMemberNames(acting.branchId, acting.role, id, body.body, Mutation(key))
                is Body.OfStaff -> api.updateStaffNames(acting.branchId, acting.role, id, body.body, Mutation(key))
            }
        },
        onSuccess = {
            finished.set(true)
            if (isMember) MemberChanges.changed(id)
            Feedback.show(K.FEEDBACK_NAMES)
            try {
                onDone()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Whoever listens shows its own failure on its next read.
            }
        },
        onError = { e -> _state.update { it.copy(error = errorRef(e)) } },
        reload = if (isMember) reloadAndAnnounce(id, onConflict) else onConflict,
        onBusy = { busy -> _state.update { if (busy) it.copy(busy = true, error = null) else it.copy(busy = false) } },
        newKey = newKey,
    )

    /** True once the write is done; the window closes from it. */
    val done: StateFlow<Boolean> get() = write.done

    /** True once the page or list no longer has the person: the window closes. */
    val gone: Boolean get() = subject() == null

    /** The shown name of the person, for the title. */
    val displayName: String get() = (subject() ?: first)?.displayName.orEmpty()

    /** Checks the input and starts the write on the app scope, so it is announced even if the window has gone. */
    fun submit() = write.submit()

    /** As [submit], but waits for the outcome. True once it is written. */
    suspend fun confirm(): Boolean = write.confirm()

    private fun edit(change: (EditNamesState) -> EditNamesState) {
        _state.update(change)
        write.inputsChanged()
    }

    fun setNameHe(text: String) = edit { it.copy(nameHe = text.take(NAME_MAX), heError = null, missing = false) }

    fun setNameEn(text: String) = edit { it.copy(nameEn = text.take(NAME_MAX), enError = null, missing = false) }

    /** The body to send, or null when the names are not complete (their red lines show) or the write is done. */
    private fun prepare(): Body? {
        if (finished.get()) return null
        val current = subject() ?: return null
        val s = _state.value
        val names = checkNames(s.nameHe, s.nameEn, current.nameHe, current.nameEn)
        if (!names.ok) {
            _state.update { it.copy(heError = names.heError, enError = names.enError, missing = names.missing) }
            return null
        }
        return when (current) {
            is NamesSubject.Member -> Body.OfMember(UpdateMemberNamesBody(names.nameHe, names.nameEn, current.version))
            is NamesSubject.Staff -> Body.OfStaff(UpdateStaffNamesBody(names.nameHe, names.nameEn, current.version))
        }
    }
}
