package dev.omni.pilot.staff

import dev.omni.pilot.accounts.AccountSubject
import dev.omni.pilot.accounts.RecoveryModel
import dev.omni.pilot.accounts.SessionsRevokeModel
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.ClientToMove
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.model.Access
import dev.omni.pilot.api.model.SetStaffAccessBody
import dev.omni.pilot.api.model.StaffRow
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.setStaffAccess
import dev.omni.pilot.api.staffFutureAppointments
import dev.omni.pilot.api.localities
import dev.omni.pilot.api.model.Locality
import dev.omni.pilot.api.staffList
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.media.ExpiryThrottle
import dev.omni.pilot.members.EditNamesModel
import dev.omni.pilot.members.NamesSubject
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * The live [rows], as the server sends them (off staff last), from the last good read. [error] is an errorRef; the rows shown stay.
 * [savingId] is the row whose access write is in flight; [accessError] is the errorRef of the last refused one (D499) and
 * [accessErrorId] the staff id it is about, so a card shows it only for its own person.
 */
data class StaffListState(
    val rows: List<StaffRow> = emptyList(),
    val loaded: Boolean = false,
    val error: String? = null,
    val savingId: String? = null,
    val accessError: String? = null,
    val accessErrorId: String? = null,
)

/** The code of the answer that asks to confirm moving a client's number to staff (D500). */
internal const val CLIENT_MOVE = "CLIENT_MOVE_CONFIRMATION_REQUIRED"

/**
 * The Staff list (port of the desktop `StaffPage`, plan 36, D332-D334): the staff with a live grant in the branch, read for a
 * role with `staff.admin` (any other makes no call). The windows are made by [window]; each reads this list again through
 * [reload] when it needs the winner's row.
 */
class StaffListModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    clock: () -> Long = System::currentTimeMillis,
) {
    private val _state = MutableStateFlow(StaffListState())
    private val throttle = ExpiryThrottle(clock)
    val state: StateFlow<StaffListState> = _state.asStateFlow()

    /** The staff id of the actor at this branch, for the `staff.you` mark. */
    val ownStaffId: String? get() = acting.staffId

    /** Counts the reads, so an answer that is no longer the newest one is dropped. */
    private val reads = AtomicInteger()

    /** Reads the list. A failed read keeps the rows and sets the error; a good one clears it. */
    suspend fun load() {
        if (!acting.staff.staffAdmin) {
            _state.update { it.copy(loaded = true) }
            return
        }
        try {
            reload()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // The error is already in the state.
        }
    }

    /**
     * A row's picture failed (its link probably ran out): read the list again for fresh links, at most once a minute, so several
     * pictures failing together read once and links that stay bad cannot make the screen read in a loop.
     */
    suspend fun onMediaExpired() {
        if (throttle.tryAcquire()) load()
    }

    /** Reads the list and returns it. Throws what the call throws, after keeping the rows and setting the error. */
    suspend fun reload(): List<StaffRow> {
        val n = reads.incrementAndGet()
        try {
            val rows = api.staffList(acting.branchId, acting.role).staff
            if (n == reads.get()) _state.update { it.copy(rows = rows, loaded = true, error = null) }
            return rows
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (n == reads.get()) _state.update { it.copy(error = errorRef(e)) }
            throw e
        }
    }

    /** Ruling 7: Change roles only when none of the row's roles ranks above the acting role. */
    fun mayChange(row: StaffRow): Boolean = !outranks(row.roles, acting.role)

    /** The names window on [row] (L16): `staff.admin` and the rank rule of [mayChange]. */
    fun mayEditNames(row: StaffRow): Boolean = acting.staff.staffAdmin && mayChange(row)

    private val _localities = MutableStateFlow<List<Locality>?>(null)

    /** The government's list of localities for the address fields of the edit mode; null while it loads or when loading failed. */
    val localities: StateFlow<List<Locality>?> = _localities.asStateFlow()

    /** Reads the localities once, when an edit mode opens. A failed read leaves the address fields usable (the address can still be cleared). */
    suspend fun loadLocalities() {
        if (_localities.value != null) return
        try {
            _localities.value = api.localities().localities
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // The address fields stay usable without the list.
        }
    }

    /** Reads the list again for the typed input's sake; a failure is already in the state, and the rows stay. */
    private suspend fun reloadQuietly(): Boolean = try {
        reload()
        true
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        false
    }

    /**
     * The form of [row]'s edit mode (S06, D512): the names window's form and save, over the copy of the person this list read last
     * (so a press sends that version). Another person's card also holds the email and the home address. A success reads the list
     * again so the new values show; any refusal does too, so a names step that was saved is not sent twice; a `VERSION_CONFLICT`
     * reads it through the form's own reload.
     */
    fun editForm(row: StaffRow, scope: CoroutineScope, lang: Lang): EditNamesModel {
        val id = row.staff_id
        return EditNamesModel(
            api, acting, scope,
            subject = { _state.value.rows.firstOrNull { it.staff_id == id }?.let { NamesSubject.Staff(it) } ?: if (!_state.value.loaded) NamesSubject.Staff(row) else null },
            onConflict = ::reloadQuietly,
            onDone = { reload() },
            contact = id != acting.staffId,
            localities = { _localities.value },
            lang = lang,
            savedNote = K.STAFF_DETAILS_SAVED,
            onRefused = { reloadQuietly() },
        )
    }

    /**
     * The access switch (D499): `staff.access`, every role of the row grantable by the acting role (the server refuses
     * otherwise), and never the actor's own row.
     */
    fun mayAccess(row: StaffRow): Boolean =
        acting.staff.staffAccess && row.staff_id != acting.staffId && mayGrantAll(row.roles, acting.role)

    /** The future appointments [row] has in this branch, for the turn-off question; null when the read fails (the question is then asked without it). */
    suspend fun futureCount(row: StaffRow): Int? = try {
        api.staffFutureAppointments(acting.branchId, row.staff_id, acting.role).count
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }

    /**
     * Turns [row]'s access off or on with the row's version (D499). The switch is disabled while it runs ([StaffListState.savingId]);
     * a success reads the list again (the order changes). A refusal sets [StaffListState.accessError] and
     * [StaffListState.accessErrorId] (this row); `VERSION_CONFLICT` also reads the list again, so the winner's row shows. The
     * screen clears the refusal whenever an edit mode starts or ends.
     *
     * Turning access on for a person whose number is a live client of the branch again is answered
     * `CLIENT_MOVE_CONFIRMATION_REQUIRED` (D500): nothing is written, no error is set, and the client is returned so the screen can
     * ask. The yes calls this again with [moveClient] true. Null in every other case.
     */
    suspend fun setAccess(row: StaffRow, on: Boolean, moveClient: Boolean = false): ClientToMove? {
        _state.update { it.copy(savingId = row.staff_id, accessError = null, accessErrorId = null) }
        try {
            api.setStaffAccess(
                acting.branchId, row.staff_id, acting.role,
                SetStaffAccessBody(if (on) Access.on else Access.off, row.version, move_client = if (moveClient) true else null),
                Mutation(newIdempotencyKey()),
            )
            try { reload() } catch (e: CancellationException) { throw e } catch (_: Exception) { /* the error is in the state; the rows stay */ }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            val ask = (e as? ApiProblem)?.takeIf { it.code == CLIENT_MOVE }?.client
            if (ask != null) return ask
            _state.update { it.copy(accessError = errorRef(e), accessErrorId = row.staff_id) }
            if ((e as? ApiProblem)?.code == "VERSION_CONFLICT") {
                try { reload() } catch (c: CancellationException) { throw c } catch (_: Exception) { /* the rows stay */ }
            }
        } finally {
            _state.update { it.copy(savingId = null) }
        }
        return null
    }

    /** Clears the access error and whom it was about, once it has been read. */
    fun clearAccessError() = _state.update { it.copy(accessError = null, accessErrorId = null) }

    /**
     * "Sign out of all devices" on [row]: needs `staff.sessions_revoke`, the rank rule of [mayChange], and never the actor's own
     * row (the server would sign the actor out too).
     */
    fun mayRevokeSessions(row: StaffRow): Boolean = acting.staff.revokesStaffSessions && mayAct(row)

    /** The number change on [row]: needs `accounts.recover`, the rank rule of [mayChange], and never the actor's own row. */
    fun mayRecover(row: StaffRow): Boolean = acting.staff.recoversAccounts && mayAct(row)

    private fun mayAct(row: StaffRow): Boolean = row.staff_id != acting.staffId && mayChange(row)

    /** The sign-out window over [row]. */
    fun revokeWindow(row: StaffRow): SessionsRevokeModel =
        SessionsRevokeModel(api, acting, AccountSubject.Staff(row.staff_id, row.display_name), onDone = {})

    /** The number-change window over [row]; a success reads the list again so the new phone shows. */
    fun recoveryWindow(row: StaffRow): RecoveryModel =
        RecoveryModel(api, acting, AccountSubject.Staff(row.staff_id, row.display_name), onDone = { reload() })

    /**
     * The window for [mode], over [row] (as last read; null for add). [scope] is the app scope, so a write is announced even
     * if the window has gone.
     */
    fun window(mode: StaffMode, row: StaffRow?, scope: CoroutineScope): StaffWindowModel =
        StaffWindowModel(api, acting, scope, mode, { row }, ::reload)
}
