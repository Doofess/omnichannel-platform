package dev.omni.pilot.home

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.AppointmentQuery
import dev.omni.pilot.api.appointments
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.staff.isStaff
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** [next] is the first upcoming appointment, or null when there is none. [error] is an errorRef; the card shown stays. */
data class HomeState(val next: Appointment? = null, val loaded: Boolean = false, val error: String? = null)

/**
 * Home's next appointment: a member's own, or a trainer's or consultant's own. A receptionist or manager has no such
 * card and makes no call ([showsNext] is false).
 */
class HomeViewModel(
    private val api: ApiClient,
    private val acting: ActingContext,
) {
    private val _state = MutableStateFlow(HomeState())
    val state: StateFlow<HomeState> = _state.asStateFlow()

    private val mutex = Mutex()

    /** Whose Home this is, so the card names the other party. */
    val role: ActingRole get() = acting.role

    /** Whether this role has the Members card on Home: every staff role, as the calendar's Members button was (D417). */
    val seesMembers: Boolean get() = acting.role.isStaff()

    /** Whether this role has a Sales section, so Home shows its card (by permission, never by role name). */
    val seesSales: Boolean get() = acting.sales.sees

    /** Whether this role administers staff, so Home shows the Staff card (by permission, plan 36). */
    val seesStaff: Boolean get() = acting.staff.staffAdmin

    /** Whether this role approves desk requests, so Home shows the desk card (by permission `members.desk_verify`). */
    val seesDesk: Boolean get() = acting.staff.deskVerify

    /** Whether this role books tours (own or any), so Home shows New tour (by permission, D382). */
    val booksTours: Boolean get() = acting.staff.booksOwnTours || acting.staff.booksAnyTour

    val showsNext: Boolean get() = !acting.role.isStaff() || isProvider

    private val isProvider get() = acting.role == ActingRole.trainer || acting.role == ActingRole.consultant

    suspend fun refresh() = mutex.withLock {
        if (!showsNext) {
            _state.value = HomeState(loaded = true)
            return@withLock
        }
        try {
            // A provider asks for their own appointments; without a card there is nothing to ask for.
            val staffId = if (isProvider) acting.ownStaffId() else null
            val next = if (isProvider && staffId == null) {
                null
            } else {
                api.appointments(acting.branchId, acting.role, AppointmentQuery(view = "upcoming", providerStaffId = staffId, limit = 1)).data.firstOrNull()
            }
            _state.value = HomeState(next = next, loaded = true)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = errorRef(e)) }
        }
    }

    /** Every appointment write, from any screen, refreshes the card. Runs until cancelled. */
    suspend fun watch() {
        AppointmentChanges.events.collect { refresh() }
    }
}
