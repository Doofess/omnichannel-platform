package dev.omni.pilot.members

import dev.omni.pilot.accounts.AccountSubject
import dev.omni.pilot.accounts.RecoveryModel
import dev.omni.pilot.accounts.SessionsRevokeModel
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.AppointmentQuery
import dev.omni.pilot.api.appointments
import dev.omni.pilot.api.member
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.Key
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.Package
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.api.model.ProviderProviderProfileKind
import dev.omni.pilot.api.model.StandingSeries
import dev.omni.pilot.api.packages
import dev.omni.pilot.api.providers
import dev.omni.pilot.api.setCoupleColour
import dev.omni.pilot.api.setMemberColour
import dev.omni.pilot.api.standingSeries
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.onboarding.errorRef
import java.time.LocalDate
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** How many upcoming appointments the page lists. */
private const val UPCOMING_LIMIT = 20

/**
 * What a member's page shows. [packages] is null until read, and stays null for a member whose credits are all null (the
 * route is then never called). [error] is an errorRef; the page then shows the banner and nothing else.
 * [standing] is null unless the role may see the member's standing times ([MemberGates.canStand]).
 */
data class MemberPageState(
    val member: Member? = null,
    val ownStaffId: String? = null,
    val gates: MemberGates? = null,
    val packages: List<Package>? = null,
    val upcoming: List<Appointment>? = null,
    val standing: StandingState? = null,
    val loading: Boolean = true,
    val error: String? = null,
)

/**
 * The member's standing weekly times. [allowed] is always true when this exists (the role may see them). [profileId] is the
 * assigned trainer's enabled trainer profile, null when there is none (then [series] is empty). [series] is the trainer's
 * whole list; after a failed read it keeps the last good one, so an open stop window does not lose its series, and [fresh]
 * says whether the list is from the latest read. [error] is an errorRef.
 */
data class StandingState(
    val allowed: Boolean,
    val profileId: String?,
    val series: List<StandingSeries>?,
    val fresh: Boolean,
    val error: String?,
)

/** The centred window open over the page, with the model that holds its input (so a refresh of the page cannot drop it). */
sealed interface PackageWindow {
    data class Add(val model: AddPackageModel) : PackageWindow

    data class Extend(val model: ExtendExpiryModel) : PackageWindow

    data class Reassign(val model: ReassignModel) : PackageWindow

    data class Consultant(val model: ConsultantModel) : PackageWindow

    data class Unlink(val model: UnlinkModel) : PackageWindow

    data class Stop(val model: StopSeriesModel) : PackageWindow

    data class Free(val model: FreeWorkoutModel) : PackageWindow

    data class Activity(val model: ActivityModel) : PackageWindow

    data class MembershipExpiry(val model: MembershipExpiryModel) : PackageWindow

    data class ClientNumber(val model: ClientNumberModel) : PackageWindow
    data class Names(val model: EditNamesModel) : PackageWindow

    data class Revoke(val model: SessionsRevokeModel) : PackageWindow

    data class Recover(val model: RecoveryModel) : PackageWindow
}

/**
 * Port of `MemberPage.tsx` and `useMember.ts`: the member, the packages (only when a credit is set) and the next twenty
 * appointments. Reads run in that order; a failure anywhere shows the error and leaves the next [load] to try again.
 */
class MemberPageViewModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val scope: CoroutineScope,
    private val memberId: String,
    private val today: () -> LocalDate = { JerusalemTime.today() },
) {
    private val role: ActingRole = acting.role

    /** The member's purchase totals and history (D329); the page and the history screen read their own copies. */
    val purchases = PurchasesModel(api, acting, memberId)
    private val _state = MutableStateFlow(MemberPageState())
    val state: StateFlow<MemberPageState> = _state.asStateFlow()
    private val gen = AtomicInteger()

    // What the last good read saw: a write announced since (while this page was not listening) makes [load] read again.
    // A reload also runs on the app scope (after a conflict), so these are not main-only.
    @Volatile private var readOk = false
    @Volatile private var seenMembers = 0L
    @Volatile private var seenAppointments = 0L

    /**
     * Reads the page once. A later call (the page is composed again, on a rotation or on the return from a booking) reads
     * only when a member or an appointment write was announced since the last good read, or when that read failed.
     */
    suspend fun load() {
        if (readOk && seenMembers == MemberChanges.version.value && seenAppointments == AppointmentChanges.version.value) return
        reload()
    }

    /**
     * Reads the member, then the packages, then the upcoming appointments. The newest call wins. True when this call read
     * fresh data and showed it; false when the read failed or a newer call took over (that one shows the page or its error).
     */
    suspend fun reload(): Boolean {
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
            val gates = memberGates(role, member, own, acting.staff, acting.mayCouples, acting.powers, acting.memberId)
            val standing = if (gates.canStand) readStanding(member) else null
            if (mine != gen.get()) return false
            _state.update {
                MemberPageState(
                    member = member, ownStaffId = own, gates = gates,
                    packages = packages, upcoming = upcoming, standing = standing, loading = false, error = null,
                )
            }
            readOk = true
            seenMembers = members
            seenAppointments = appointments
            return true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (mine != gen.get()) return false
            readOk = false
            _state.update { it.copy(loading = false, error = errorRef(e)) }
            return false
        }
    }

    /**
     * Reads the assigned trainer's enabled trainer profile and its standing series. A failure does not fail the page: it is
     * kept in [StandingState.error] and the last good list stays.
     */
    private suspend fun readStanding(member: Member): StandingState {
        val before = _state.value.standing
        try {
            val trainerId = member.assigned_trainer?.staff_id
            val profileId = api.providers(acting.branchId, role, kind = "trainer")
                .firstOrNull { it.id == trainerId }
                ?.provider_profiles?.firstOrNull { it.kind == ProviderProviderProfileKind.TRAINER && it.enabled }?.id
            val series = if (profileId != null) api.standingSeries(acting.branchId, role, profileId) else emptyList()
            return StandingState(allowed = true, profileId = profileId, series = series, fresh = true, error = null)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            return StandingState(allowed = true, profileId = before?.profileId, series = before?.series, fresh = false, error = errorRef(e))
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
        val model = AddPackageModel(api, acting, scope, { _state.value.member ?: member }, kind, trainers, ::reload, today = today())
        failure?.let(model::showError)
        _window.value = PackageWindow.Add(model)
    }

    /** Opens the extend-expiry window for the package [packageId] of this page's list. */
    fun openExtendExpiry(packageId: String) {
        if (_window.value != null) return
        val model = ExtendExpiryModel(api, acting, scope, memberId, { _state.value.packages?.firstOrNull { it.id == packageId } }, ::reload)
        if (model.gone) return
        _window.value = PackageWindow.Extend(model)
    }

    /** Opens the change-trainer window. The enabled trainers are read first; if that fails the window opens and shows it. */
    suspend fun openReassign() {
        if (_window.value != null) return
        val member = _state.value.member ?: return
        val (providers, failure) = readProviders("trainer")
        if (_window.value != null) return
        val model = ReassignModel(api, acting, scope, { _state.value.member ?: member }, providers, ::reload, readProviders = { providersOf("trainer") })
        failure?.let(model::showError)
        _window.value = PackageWindow.Reassign(model)
    }

    /** Opens the change-consultant window, the same way. */
    suspend fun openConsultant() {
        if (_window.value != null) return
        val member = _state.value.member ?: return
        val (providers, failure) = readProviders("consultant")
        if (_window.value != null) return
        val model = ConsultantModel(api, acting, scope, { _state.value.member ?: member }, providers, ::reload, readProviders = { providersOf("consultant") })
        failure?.let(model::showError)
        _window.value = PackageWindow.Consultant(model)
    }

    /** Opens the unlink window. The couple is read by the window itself, for its version. */
    fun openUnlink() {
        if (_window.value != null) return
        val member = _state.value.member ?: return
        if (member.couple_id == null) return
        _window.value = PackageWindow.Unlink(UnlinkModel(api, acting, scope, { _state.value.member ?: member }, ::reload))
    }

    /** Opens the stop window for the active series [seriesId] of this page's list. */
    fun openStop(seriesId: String) {
        if (_window.value != null) return
        val profileId = _state.value.standing?.profileId ?: return
        val model = StopSeriesModel(api, acting, scope, profileId, { _state.value.standing?.series?.firstOrNull { it.id == seriesId } }, onConflict = {
            // The page read without its series list still returns true: the series version would be the old one.
            reload() && _state.value.standing?.fresh == true
        })
        if (model.gone) return
        _window.value = PackageWindow.Stop(model)
    }

    /** Opens the free-workout window: a give for a role that gives, a request for one that only asks (D308). */
    fun openFreeWorkout() {
        if (_window.value != null) return
        val member = _state.value.member ?: return
        val gates = _state.value.gates ?: return
        if (!gates.canGiveFree && !gates.canAskFree) return
        _window.value = PackageWindow.Free(FreeWorkoutModel(api, acting, scope, { _state.value.member ?: member }, ::reload))
    }

    /** Opens the activity window: it switches the membership the other way from how the member is now (plan 38, D098). */
    fun openActivity() {
        if (_window.value != null) return
        if (_state.value.gates?.canSetActivity != true) return
        val model = ActivityModel(api, acting, scope, { _state.value.member }, ::reload)
        if (model.gone) return
        _window.value = PackageWindow.Activity(model)
    }

    /** Opens the membership-expiry window. */
    fun openMembershipExpiry() {
        if (_window.value != null) return
        if (_state.value.gates?.canSetActivity != true) return
        val model = MembershipExpiryModel(api, acting, scope, { _state.value.member }, ::reload, today = today)
        if (model.gone) return
        _window.value = PackageWindow.MembershipExpiry(model)
    }

    /** Opens the client-number window. */
    fun openClientNumber() {
        if (_window.value != null) return
        if (_state.value.gates?.canEditClientNumber != true) return
        val model = ClientNumberModel(api, acting, scope, { _state.value.member }, ::reload)
        if (model.gone) return
        _window.value = PackageWindow.ClientNumber(model)
    }

    /** Opens the names window (`members.edit_names`; L16). */
    fun openNames() {
        if (_window.value != null) return
        if (_state.value.gates?.canEditNames != true) return
        val model = EditNamesModel(api, acting, scope, { _state.value.member?.let { NamesSubject.Member(it) } }, ::reload)
        if (model.gone) return
        _window.value = PackageWindow.Names(model)
    }

    /** Opens the sign-out-of-all-devices window (`members.sessions_revoke`). */
    fun openRevokeSessions() {
        if (_window.value != null) return
        if (_state.value.gates?.canRevokeSessions != true) return
        val member = _state.value.member ?: return
        _window.value = PackageWindow.Revoke(SessionsRevokeModel(api, acting, AccountSubject.Member(member.id, member.display_name), onDone = {}))
    }

    /** Opens the number-change window (`accounts.recover`); a success reads the page again so the new phone shows. */
    fun openRecovery() {
        if (_window.value != null) return
        if (_state.value.gates?.canRecover != true) return
        val member = _state.value.member ?: return
        _window.value = PackageWindow.Recover(RecoveryModel(api, acting, AccountSubject.Member(member.id, member.display_name), onDone = { reload() }))
    }

    // ---- the trainer's private colours (D469)

    private val _traineeColourOpen = MutableStateFlow(false)
    private val _coupleColourOpen = MutableStateFlow(false)

    /** Whether the trainee colour window is open. */
    val traineeColourOpen: StateFlow<Boolean> = _traineeColourOpen.asStateFlow()

    /** Whether the couple colour window is open. */
    val coupleColourOpen: StateFlow<Boolean> = _coupleColourOpen.asStateFlow()

    // The couple the window was opened for: a pick goes to it even if a read since has changed the page.
    @Volatile private var coupleColourFor: String? = null
    private val colourOut = Mutex()

    fun openTraineeColour() {
        if (_state.value.member?.trainee_colour == null) return
        _traineeColourOpen.value = true
    }

    fun closeTraineeColour() {
        _traineeColourOpen.value = false
    }

    fun openCoupleColour() {
        val member = _state.value.member ?: return
        if (member.couple_colour == null || member.couple_id == null) return
        coupleColourFor = member.couple_id
        _coupleColourOpen.value = true
    }

    fun closeCoupleColour() {
        _coupleColourOpen.value = false
    }

    /** Closes the window and sends [key] (null = by session type) on the long-lived scope; see [send]. */
    fun pickTraineeColour(key: Key?): Job? {
        _traineeColourOpen.value = false
        return send { api.setMemberColour(acting.branchId, role, memberId, key) }
    }

    /** As [pickTraineeColour], for the couple the window was opened for. */
    fun pickCoupleColour(key: Key?): Job? {
        _coupleColourOpen.value = false
        val coupleId = coupleColourFor ?: _state.value.member?.couple_id ?: return null
        return send { api.setCoupleColour(acting.branchId, role, coupleId, key) }
    }

    /**
     * Runs [write] one at a time (the last pick is the one the server ends on). A colour is private: no notice and no
     * version, so success only reads the member again and tells the calendars. A failure (a 404 when the couple was unlinked
     * meanwhile) reads the member again, so a stale row goes away, and then shows the error banner.
     */
    private fun send(write: suspend () -> Unit): Job =
        scope.launch {
            colourOut.withLock {
                try {
                    write()
                    reload()
                    AppointmentChanges.changedAll()
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    reload()
                    _state.update { it.copy(error = errorRef(e)) }
                }
            }
        }

    private suspend fun providersOf(kind: String): List<Provider> = api.providers(acting.branchId, role, kind = kind)

    private suspend fun readProviders(kind: String): Pair<List<Provider>, String?> =
        try {
            providersOf(kind) to null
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
