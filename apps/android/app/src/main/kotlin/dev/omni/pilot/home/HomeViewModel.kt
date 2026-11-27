package dev.omni.pilot.home

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.AppointmentQuery
import dev.omni.pilot.api.appointmentTypes
import dev.omni.pilot.api.appointments
import dev.omni.pilot.api.member
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.appointments.member.bookingTrainerName
import dev.omni.pilot.appointments.staff.canBookSomewhere
import dev.omni.pilot.appointments.staff.offersTour
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.staff.isStaff
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** [next] is the first upcoming appointment, or null when there is none. [error] is an errorRef; the card shown stays. */
data class HomeState(
    val next: Appointment? = null,
    val loaded: Boolean = false,
    val error: String? = null,
    /** Staff: this role can book an appointment or a tour, so Home shows New appointment (S22, D530). */
    val canBook: Boolean = false,
    /** A member: the assigned trainer's name while the member can book, so Home shows "Book with {trainer}". */
    val bookWith: String? = null,
)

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

    /** Whether the role could book at all, so the types are worth reading: a provider, or a role that books for others. */
    private val mayBook: Boolean get() = isProvider || acting.staff.meetingsOnly || acting.staff.seesAllProviders

    val showsNext: Boolean get() = !acting.role.isStaff() || isProvider

    private val isProvider get() = acting.role == ActingRole.trainer || acting.role == ActingRole.consultant

    /**
     * The booking card: staff by tour rights (the form offers Tour with no type to book) or the calendar's own check (no call
     * for a role that cannot book), a member by the appointments page's. Null when the read failed: the card shown stays.
     */
    private suspend fun readBooking(): HomeState? {
        try {
            if (acting.role.isStaff()) {
                if (offersTour(acting.staff)) return HomeState(canBook = true)
                if (!mayBook) return HomeState()
                val types = api.appointmentTypes(acting.branchId, acting.role)
                return HomeState(canBook = canBookSomewhere(types, acting.role, acting.staff))
            }
            val id = acting.memberId ?: return HomeState()
            return HomeState(bookWith = api.member(acting.branchId, acting.role, id).bookingTrainerName())
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Best effort, like the appointments page's header: a failed read changes no card.
            return null
        }
    }

    /** The first upcoming appointment. A provider asks for their own; without a card there is nothing to ask for. */
    private suspend fun readNext(): Appointment? {
        val staffId = if (isProvider) acting.ownStaffId() else null
        if (isProvider && staffId == null) return null
        return api.appointments(acting.branchId, acting.role, AppointmentQuery(view = "upcoming", providerStaffId = staffId, limit = 1)).data.firstOrNull()
    }

    /** Reads the booking card beside the next appointment, so neither waits for the other, and shows both at once. */
    suspend fun refresh() = mutex.withLock {
        coroutineScope {
            val booking = async { readBooking() }
            var next: Appointment? = null
            var failure: String? = null
            if (showsNext) {
                try {
                    next = readNext()
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    failure = errorRef(e)
                }
            }
            val card = booking.await()
            _state.update { s ->
                val kept = if (card == null) s else s.copy(canBook = card.canBook, bookWith = card.bookWith)
                if (failure != null) kept.copy(error = failure) else kept.copy(next = next, loaded = true, error = null)
            }
        }
    }

    /** Every appointment write, from any screen, refreshes the card. Runs until cancelled. */
    suspend fun watch() {
        AppointmentChanges.events.collect { refresh() }
    }
}
