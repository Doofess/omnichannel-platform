package dev.omni.pilot.staff

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.model.StaffRow
import dev.omni.pilot.api.staffList
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** The live [rows], by staff number as the server sends them, from the last good read. [error] is an errorRef; the rows shown stay. */
data class StaffListState(
    val rows: List<StaffRow> = emptyList(),
    val loaded: Boolean = false,
    val error: String? = null,
)

/**
 * The Staff list (port of the desktop `StaffPage`, plan 36, D332-D334): the staff with a live grant in the branch, read for a
 * role with `staff.admin` (any other makes no call). The windows are made by [window]; each reads this list again through
 * [reload] when it needs the winner's row.
 */
class StaffListModel(
    private val api: ApiClient,
    private val acting: ActingContext,
) {
    private val _state = MutableStateFlow(StaffListState())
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

    /**
     * Remove from branch needs every role of the row to be grantable by the acting role (the server's deactivate refuses
     * otherwise), and never the actor's own row.
     */
    fun mayRemove(row: StaffRow): Boolean = row.staff_id != acting.staffId && dev.omni.pilot.staff.mayRemove(row.roles, acting.role)

    /**
     * The window for [mode], over [row] (as last read; null for add). [scope] is the app scope, so a write is announced even
     * if the window has gone.
     */
    fun window(mode: StaffMode, row: StaffRow?, scope: CoroutineScope): StaffWindowModel =
        StaffWindowModel(api, acting, scope, mode, { row }, ::reload)
}
