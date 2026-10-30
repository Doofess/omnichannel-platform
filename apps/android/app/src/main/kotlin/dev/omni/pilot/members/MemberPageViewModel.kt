package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.AppointmentQuery
import dev.omni.pilot.api.appointments
import dev.omni.pilot.api.member
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.Package
import dev.omni.pilot.api.packages
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.onboarding.errorRef
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.update

/** How many upcoming appointments the page lists. */
private const val UPCOMING_LIMIT = 20

/**
 * What a member's page shows. [packages] is null until read, and stays null for a member whose credits are all null (the
 * route is then never called). [error] is an errorRef; the page then shows the banner and nothing else.
 * Later tasks add the standing times (Task 8).
 */
data class MemberPageState(
    val member: Member? = null,
    val ownStaffId: String? = null,
    val gates: MemberGates? = null,
    val packages: List<Package>? = null,
    val upcoming: List<Appointment>? = null,
    val loading: Boolean = true,
    val error: String? = null,
)

/**
 * Port of `MemberPage.tsx` and `useMember.ts`: the member, the packages (only when a credit is set) and the next twenty
 * appointments. Reads run in that order; a failure anywhere shows the error and leaves the next [load] to try again.
 */
class MemberPageViewModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val memberId: String,
) {
    private val role: ActingRole = acting.role
    private val _state = MutableStateFlow(MemberPageState())
    val state: StateFlow<MemberPageState> = _state.asStateFlow()
    private val gen = AtomicInteger()

    // What the last good read saw: a write announced since (while this page was not listening) makes [load] read again.
    private var readOk = false
    private var seenMembers = 0L
    private var seenAppointments = 0L

    /**
     * Reads the page once. A later call (the page is composed again, on a rotation or on the return from a booking) reads
     * only when a member or an appointment write was announced since the last good read, or when that read failed.
     */
    suspend fun load() {
        if (readOk && seenMembers == MemberChanges.version.value && seenAppointments == AppointmentChanges.version.value) return
        reload()
    }

    /** Reads the member, then the packages, then the upcoming appointments. The newest call wins. */
    suspend fun reload() {
        val mine = gen.incrementAndGet()
        // The counts before the reads: a write that lands during them is read again next time.
        val members = MemberChanges.version.value
        val appointments = AppointmentChanges.version.value
        try {
            val own = acting.ownStaffId()
            val member = api.member(acting.branchId, role, memberId)
            val packages = if (hasCredit(member)) api.packages(acting.branchId, role, memberId) else null
            val upcoming = api.appointments(
                acting.branchId, role,
                AppointmentQuery(view = "upcoming", memberId = memberId, limit = UPCOMING_LIMIT),
            ).data
            if (mine != gen.get()) return
            _state.update {
                MemberPageState(
                    member = member, ownStaffId = own, gates = memberGates(role, member, own),
                    packages = packages, upcoming = upcoming, loading = false, error = null,
                )
            }
            readOk = true
            seenMembers = members
            seenAppointments = appointments
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (mine != gen.get()) return
            readOk = false
            _state.update { it.copy(loading = false, error = errorRef(e)) }
        }
    }

    /** Reads again whenever this member changes. Runs until cancelled. */
    suspend fun watch() {
        MemberChanges.events.filter { it == memberId }.collect { reload() }
    }

    private fun hasCredit(m: Member) = m.credit != null || m.couples_credit != null || m.counselling_credit != null
}
