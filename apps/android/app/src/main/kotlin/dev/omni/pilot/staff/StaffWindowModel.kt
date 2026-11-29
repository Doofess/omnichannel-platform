package dev.omni.pilot.staff

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.ClientToMove
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.changeStaffRoles
import dev.omni.pilot.api.createStaff
import dev.omni.pilot.api.model.CreateStaffBody
import dev.omni.pilot.api.model.StaffRoleInput
import dev.omni.pilot.api.model.StaffRolesBody
import dev.omni.pilot.api.model.StaffRow
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.onboarding.normalizePhone
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.ui.ConfirmedWrite
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.NamePart
import dev.omni.pilot.ui.NamePartsDraft
import dev.omni.pilot.ui.NamesNeed
import dev.omni.pilot.ui.PersonDetails
import dev.omni.pilot.ui.birthDateToIso
import dev.omni.pilot.ui.checkNameParts
import dev.omni.pilot.ui.joinName
import dev.omni.pilot.ui.shownName
import java.time.Instant
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

enum class StaffMode { Add, Roles }

/**
 * What a staff window holds. [row] is the person as last read (roles; after a conflict it is the winner's row).
 * [selected] are the chosen role names. [confirming] is the second step. [error] is an
 * errorRef. [dead] says the window can no longer succeed (the error stays, Confirm is off). [done] is the catalog key of the
 * feedback text once the write went through. [clientMove] is the question open after the server answered
 * `CLIENT_MOVE_CONFIRMATION_REQUIRED` (D500): the client whose number is about to move to staff. [moveClient] is the yes to it, sent as
 * `move_client`; any edit, going back or a No takes it away again.
 */
data class StaffWindowState(
    val names: NamePartsDraft = NamePartsDraft(),
    val nameErrors: Map<NamePart, String> = emptyMap(),
    val phone: String = "",
    val startedOn: String = "",
    val startedOnError: String? = null,
    val selected: List<String> = emptyList(),
    val reason: String = "",
    val phoneError: Boolean = false,
    val rolesError: Boolean = false,
    val reasonError: Boolean = false,
    val confirming: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val dead: Boolean = false,
    val done: String? = null,
    val row: StaffRow? = null,
    val clientMove: ClientToMove? = null,
    val moveClient: Boolean = false,
) {
    /** The name the confirmation shows: the viewer's language, the other one when that is empty. */
    fun shownName(lang: Lang): String = shownName(joinName(names.firstHe, names.lastHe), joinName(names.firstEn, names.lastEn), lang)
}

private const val REASON_MAX = 500
private const val NOT_FOUND = "NOT_FOUND"
private val BACK_TO_FORM = setOf("PHONE_INVALID", "STAFF_PHONE_TAKEN", "PHONE_IS_CLIENT", "CLIENT_LINKED_TO_PARTNER")

/** The answers after which this window can no longer succeed: the error stays, Confirm turns off and the list reloads (every mode). */
private val DEAD = setOf("ROLE_GRANT_FORBIDDEN", "LAST_OWN_MANAGER_ROLE", NOT_FOUND)

/** What one send holds. */
private sealed interface StaffWrite {
    class Add(val body: CreateStaffBody) : StaffWrite
    class Roles(val id: String, val body: StaffRolesBody) : StaffWrite
}

/**
 * The window that adds a staff member or changes their roles (port of the desktop
 * `StaffWindow`, D332-D334, D278): a form, then a confirmation step ([next]), then the send ([confirm]). Change roles
 * carries a required reason (sent trimmed) and the version of the row as last read.
 *
 * It is one intent ([ConfirmedWrite]): after a dropped connection another press resends the same body under the same key; an
 * edit, or any answer from the server, makes a new one. [onStale] reads the list again and returns it. The answers about the
 * number (`PHONE_INVALID`, `STAFF_PHONE_TAKEN`, `PHONE_IS_CLIENT`, and D501's `CLIENT_LINKED_TO_PARTNER`) go back to the form with
 * the error. `ROLE_GRANT_FORBIDDEN`, `LAST_OWN_MANAGER_ROLE` and `NOT_FOUND` keep
 * the error, turn Confirm off and reload the list. `VERSION_CONFLICT` takes the winner's row from the new list and goes back to
 * the form with the winner's roles (the next press sends the new version under a new key); if the row is gone it is handled as
 * `NOT_FOUND`.
 */
class StaffWindowModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    val mode: StaffMode,
    row: () -> StaffRow?,
    private val onStale: suspend () -> List<StaffRow>,
    newKey: () -> String = ::newIdempotencyKey,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private val id: String?
    private val _state: MutableStateFlow<StaffWindowState>

    init {
        val first = if (mode == StaffMode.Add) null else row()
        id = first?.staff_id
        val gone = mode != StaffMode.Add && first == null
        _state = MutableStateFlow(
            StaffWindowState(
                row = first,
                selected = if (mode == StaffMode.Roles) sortRoles(first?.roles ?: emptyList()) else emptyList(),
                dead = gone,
                error = if (gone) NOT_FOUND else null,
            ),
        )
    }

    val state: StateFlow<StaffWindowState> = _state.asStateFlow()

    private val grantable: List<String> = grantableRoles(acting.role).map { it.wire }

    /** The chips, in staff order: what the actor may grant, plus (change) what the person holds. */
    fun shownRoles(): List<String> {
        val held = if (mode == StaffMode.Roles) _state.value.row?.roles ?: emptyList() else emptyList()
        return sortRoles((grantable + held).distinct())
    }

    /** Held roles the actor may not grant: shown, never switchable (ruling 7). */
    fun locked(): List<String> {
        if (mode != StaffMode.Roles) return emptyList()
        return (_state.value.row?.roles ?: emptyList()).filter { it !in grantable }
    }

    /** The known roles added and removed against the held ones (change). */
    fun diff(): Pair<List<String>, List<String>> = roleDiff(_state.value.row?.roles ?: emptyList(), _state.value.selected)

    /** Change roles with nothing changed: Continue stays off. */
    fun unchanged(): Boolean = mode == StaffMode.Roles && diff().let { it.first.isEmpty() && it.second.isEmpty() }

    private val write = ConfirmedWrite(
        scope,
        prepare = ::prepare,
        send = { w, key ->
            val m = Mutation(key)
            when (w) {
                is StaffWrite.Add -> api.createStaff(acting.branchId, acting.role, w.body, m)
                is StaffWrite.Roles -> api.changeStaffRoles(acting.branchId, w.id, acting.role, w.body, m)
            }
        },
        onSuccess = {
            val text = when (mode) {
                StaffMode.Add -> K.FEEDBACK_STAFF_ADDED
                StaffMode.Roles -> K.FEEDBACK_STAFF_ROLES_CHANGED
            }
            Feedback.show(text)
            // The list shows the write: read it again (a failure here only leaves the list as it was).
            stale()
            _state.update { it.copy(done = text) }
        },
        onError = ::failed,
        reload = ::reloaded,
        onBusy = { busy -> _state.update { if (busy) it.copy(busy = true, error = null) else it.copy(busy = false) } },
        newKey = newKey,
        allowHeld = { _state.value.confirming },
    )

    private fun edit(change: (StaffWindowState) -> StaffWindowState) {
        _state.update { change(it).copy(moveClient = false, clientMove = null) }
        write.inputsChanged()
    }

    /** Types into one name part (cut to 50); the error under that part goes away. */
    fun setName(part: NamePart, text: String) = edit { it.copy(names = it.names.typed(part, text), nameErrors = it.nameErrors - part) }

    fun setPhone(text: String) = edit { it.copy(phone = text, phoneError = false) }

    /** The typed `DD/MM/YYYY` start date (Add only). */
    fun setStartedOn(typed: String) = edit { it.copy(startedOn = typed, startedOnError = null) }

    /**
     * The start date as ISO, or the `staff.startedOn*` key that says what is wrong: empty is [K.STAFF_STARTED_ON_MISSING], a date
     * that does not exist or is outside 1980-01-01 to one year after today (Asia/Jerusalem) is [K.STAFF_STARTED_ON_INVALID].
     */
    private fun checkStartedOn(typed: String): Pair<String?, String?> {
        val t = typed.trim()
        if (t.isEmpty()) return null to K.STAFF_STARTED_ON_MISSING
        val iso = birthDateToIso(t)
        val today = Instant.ofEpochMilli(clock()).atZone(JerusalemTime.ZONE).toLocalDate().toString()
        return if (iso == null || !PersonDetails.isStartDate(iso, today)) null to K.STAFF_STARTED_ON_INVALID else iso to null
    }

    fun setReason(text: String) = edit {
        val next = text.take(REASON_MAX)
        it.copy(reason = next, reasonError = if (next.isNotBlank()) false else it.reasonError)
    }

    /** Switches a role chip. A locked chip, or a role that is not shown, does not switch. */
    fun toggle(role: String) {
        if (role !in shownRoles() || role in locked()) return
        edit { s -> s.copy(rolesError = false, selected = sortRoles(if (role in s.selected) s.selected - role else s.selected + role)) }
    }

    /** The form's press: checks the input and, when it is complete, opens the confirmation. Sends nothing. */
    fun next() {
        val s = _state.value
        if (mode == StaffMode.Add) {
            val names = checkNameParts(s.names, need = NamesNeed.None)
            val badPhone = normalizePhone(s.phone.trim()) == null
            val badRoles = s.selected.isEmpty()
            val started = checkStartedOn(s.startedOn)
            _state.update {
                it.copy(nameErrors = NamePart.entries.mapNotNull { p -> names.errorKey(p)?.let { k -> p to k } }.toMap(), phoneError = badPhone, rolesError = badRoles, startedOnError = started.second)
            }
            if (!names.ok || badPhone || badRoles || started.second != null) return
        } else {
            val badReason = s.reason.isBlank()
            _state.update { it.copy(reasonError = badReason) }
            if (badReason || unchanged()) return
        }
        _state.update { it.copy(confirming = true, error = shownError(it)) }
    }

    /** Leaves the confirmation for the form; the input stays. */
    fun back() = _state.update { it.copy(confirming = false, error = shownError(it), moveClient = false, clientMove = null) }

    /**
     * The yes to the move question (D500): sends the same write again with `move_client` true, as a new intent. Nothing happens
     * without an open question, or while a write is still out.
     */
    fun confirmMove() {
        val s = _state.value
        if (s.clientMove == null || s.busy) return
        _state.update { it.copy(clientMove = null, moveClient = true) }
        write.submit()
    }

    /** The No to the move question: nothing is sent, the form stays as typed and the confirmation step is left. */
    fun cancelMove() = _state.update { it.copy(clientMove = null, moveClient = false, confirming = false) }

    /** The confirmation's press: sends the write (on the app scope, so it is announced even if the window has gone). */
    fun confirm() {
        if (_state.value.confirming) write.submit()
    }

    /** A dead window keeps saying why; anything else starts clean. */
    private fun shownError(s: StaffWindowState): String? = if (s.dead) s.error else null

    /** The write to send, or null when the window is dead, not confirming, or the input is not complete. */
    private fun prepare(): StaffWrite? {
        val s = _state.value
        if (s.dead || !s.confirming) return null
        return when (mode) {
            StaffMode.Add -> {
                val phone = normalizePhone(s.phone.trim()) ?: return null
                val names = checkNameParts(s.names, need = NamesNeed.None)
                if (!names.ok || s.selected.isEmpty()) return null
                val startedOn = checkStartedOn(s.startedOn).first ?: return null
                StaffWrite.Add(
                    CreateStaffBody(
                        phone_e164 = phone,
                        roles = sortRoles(s.selected).map { StaffRoleInput.valueOf(it) }, first_name_he = names.he.first, last_name_he = names.he.last, first_name_en = names.en.first, last_name_en = names.en.last,
                        move_client = if (s.moveClient) true else null, started_on = startedOn,
                    ),
                )
            }
            StaffMode.Roles -> {
                val cur = s.row ?: return null
                val reason = s.reason.trim()
                if (reason.isEmpty()) return null
                val (add, remove) = roleDiff(cur.roles, s.selected)
                StaffWrite.Roles(
                    cur.staff_id,
                    StaffRolesBody(add.map { StaffRoleInput.valueOf(it) }, remove.map { StaffRoleInput.valueOf(it) }, reason, cur.version, if (s.moveClient) true else null),
                )
            }
        }
    }

    /** Reads the list again; null when that failed (the window then works with what it has). */
    private suspend fun stale(): List<StaffRow>? = try {
        onStale()
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }

    private suspend fun failed(e: Exception) {
        val problem = e as? ApiProblem
        val ask = problem?.takeIf { it.code == CLIENT_MOVE }?.client
        if (ask != null) {
            // The number belongs to a client of this branch (D500): the window asks, it shows no error.
            _state.update { it.copy(clientMove = ask, moveClient = false, error = null) }
            return
        }
        _state.update { it.copy(error = errorRef(e)) }
        val code = problem?.code
        if (code in BACK_TO_FORM) {
            _state.update { it.copy(confirming = false) }
        } else if (code in DEAD) {
            _state.update { it.copy(dead = true) }
            stale()
        }
    }

    /** After a `VERSION_CONFLICT`: takes the winner's row and goes back to the form, or is dead when the row is gone. True: fresh data arrived. */
    private suspend fun reloaded(): Boolean {
        val found = onStale().find { it.staff_id == id }
        _state.update {
            when {
                mode == StaffMode.Add -> it
                found == null -> it.copy(dead = true, confirming = false, error = NOT_FOUND)
                else -> it.copy(row = found, selected = if (mode == StaffMode.Roles) sortRoles(found.roles) else it.selected, confirming = false)
            }
        }
        return true
    }
}
