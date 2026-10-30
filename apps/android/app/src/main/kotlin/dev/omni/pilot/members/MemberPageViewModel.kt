package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.AppointmentQuery
import dev.omni.pilot.api.appointments
import dev.omni.pilot.api.member
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.Package
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.api.model.ProviderProviderProfileKind
import dev.omni.pilot.api.packages
import dev.omni.pilot.api.providers
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.onboarding.errorRef
import java.time.LocalDate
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

/** The centred window open over the page, with the model that holds its input (so a refresh of the page cannot drop it). */
sealed interface PackageWindow {
    data class Add(val model: AddPackageModel) : PackageWindow

    data class Extend(val model: ExtendExpiryModel) : PackageWindow

    data class Reassign(val model: ReassignModel) : PackageWindow

    data class Consultant(val model: ConsultantModel) : PackageWindow

    data class Answer(val model: RequestAnswerModel) : PackageWindow

    data class Unlink(val model: UnlinkModel) : PackageWindow
}

/**
 * Port of `MemberPage.tsx` and `useMember.ts`: the member, the packages (only when a credit is set) and the next twenty
 * appointments. Reads run in that order; a failure anywhere shows the error and leaves the next [load] to try again.
 */
class MemberPageViewModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val memberId: String,
    private val today: () -> LocalDate = { JerusalemTime.today() },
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

    private val _window = MutableStateFlow<PackageWindow?>(null)

    /**
     * The add or extend window that is open, if any. The page holds it here and not in a composable, so a refresh that
     * fails and swaps the page for the error banner does not lose what was typed.
     */
    val packageWindow: StateFlow<PackageWindow?> = _window.asStateFlow()

    /**
     * Opens the add-package window for [kind]. A personal package for a member with no trainer first reads the enabled
     * trainers; if that read fails the window still opens and shows the failure.
     */
    suspend fun openAddPackage(kind: String) {
        if (_window.value != null) return
        val member = _state.value.member ?: return
        var trainers: List<Provider> = emptyList()
        var failure: String? = null
        if (kind == "personal" && member.assigned_trainer == null) {
            try {
                trainers = api.providers(acting.branchId, role, kind = "trainer").filter { p ->
                    p.provider_profiles.any { it.kind == ProviderProviderProfileKind.TRAINER && it.enabled }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                failure = errorRef(e)
            }
        }
        if (_window.value != null) return
        val model = AddPackageModel(api, acting, { _state.value.member ?: member }, kind, trainers, { reload() }, today = today())
        failure?.let(model::showError)
        _window.value = PackageWindow.Add(model)
    }

    /** Opens the extend-expiry window for the package [packageId] of this page's list. */
    fun openExtendExpiry(packageId: String) {
        if (_window.value != null) return
        val model = ExtendExpiryModel(api, acting, memberId, { _state.value.packages?.firstOrNull { it.id == packageId } }, { reload() })
        if (model.gone) return
        _window.value = PackageWindow.Extend(model)
    }

    /** Opens the change-trainer window. The enabled trainers are read first; if that fails the window opens and shows it. */
    suspend fun openReassign() {
        if (_window.value != null) return
        val member = _state.value.member ?: return
        val (providers, failure) = readProviders("trainer")
        if (_window.value != null) return
        val model = ReassignModel(api, acting, { _state.value.member ?: member }, providers, { reload() })
        failure?.let(model::showError)
        _window.value = PackageWindow.Reassign(model)
    }

    /** Opens the change-consultant window, the same way. */
    suspend fun openConsultant() {
        if (_window.value != null) return
        val member = _state.value.member ?: return
        val (providers, failure) = readProviders("consultant")
        if (_window.value != null) return
        val model = ConsultantModel(api, acting, { _state.value.member ?: member }, providers, { reload() })
        failure?.let(model::showError)
        _window.value = PackageWindow.Consultant(model)
    }

    /** Opens the question before a desk answer or a withdraw (D278). Nothing is sent until the window is confirmed. */
    fun openRequestAnswer(action: RequestAction) {
        if (_window.value != null) return
        val member = _state.value.member ?: return
        if (member.open_couple_request == null) return
        _window.value = PackageWindow.Answer(RequestAnswerModel(api, acting, { _state.value.member ?: member }, action, { reload() }))
    }

    /** Opens the unlink window. The couple is read by the window itself, for its version. */
    fun openUnlink() {
        if (_window.value != null) return
        val member = _state.value.member ?: return
        if (member.couple_id == null) return
        _window.value = PackageWindow.Unlink(UnlinkModel(api, acting, { _state.value.member ?: member }, { reload() }))
    }

    private suspend fun readProviders(kind: String): Pair<List<Provider>, String?> =
        try {
            api.providers(acting.branchId, role, kind = kind) to null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            emptyList<Provider>() to errorRef(e)
        }

    fun closePackageWindow() {
        _window.value = null
    }

    private fun hasCredit(m: Member) = m.credit != null || m.couples_credit != null || m.counselling_credit != null
}
