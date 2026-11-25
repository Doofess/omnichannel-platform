package dev.omni.pilot.gate

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Admission
import dev.omni.pilot.api.model.Me

/** What the gate knows: no session, an account read, or an account read that failed. */
sealed interface GateInput {
    data object NoSession : GateInput

    /**
     * An account read. [current] is the branch the person is working in (Home), [lastBranchId] the one last used on this
     * phone, [fresh] a sign-in that just happened (it always asks when several branches are usable), [target] the branch a
     * code was asked for from the chooser.
     */
    data class Loaded(
        val me: Me,
        val pilotBranchId: String,
        val current: String? = null,
        val lastBranchId: String? = null,
        val fresh: Boolean = false,
        val target: String? = null,
    ) : GateInput

    data object MeFailed : GateInput
}

enum class GateRoute { PhoneSignIn, Details, Pending, Chooser, Home, Retry }

/** The route and, for Home, the branch; Pending carries the build branch, the others none. */
data class GateDecision(val route: GateRoute, val branchId: String?)

/**
 * The branches as the gate sees them: [branchOptions], except that a branch whose staff access is off and that has no
 * member part is never usable, whatever else the entry says (D499; the access-off check the gate always made).
 */
internal fun gateOptions(me: Me): List<BranchOption> {
    val offNoMember = me.branches.filter { it.staff_access_off == true && it.member_id == null }.map { it.branch_id }.toSet()
    if (offNoMember.isEmpty()) return branchOptions(me, false)
    return branchOptions(me, false)
        .map { if (it.state != BranchOptionState.AccessOff && it.branchId in offNoMember) it.copy(state = BranchOptionState.AccessOff) else it }
        .sortedBy { it.state.ordinal }
}

/**
 * Phone sign-in (one route for the phone, the code and, later, the desk ticket), details form, then the branch: the
 * [GateInput.Loaded.target] when usable, the [GateInput.Loaded.current] branch when usable and the sign-in is not [GateInput.Loaded.fresh],
 * otherwise [branchEntry] (one usable branch enters it, several enter the last-used one or ask, none is Pending). A session
 * means a verified phone, so the gate reads neither the phone nor a desk request from `me`.
 */
fun nextGate(input: GateInput): GateDecision = when (input) {
    GateInput.NoSession -> GateDecision(GateRoute.PhoneSignIn, null)
    GateInput.MeFailed -> GateDecision(GateRoute.Retry, null)
    is GateInput.Loaded -> {
        val options = gateOptions(input.me)
        val usable = options.filter { it.state == BranchOptionState.Usable }.map { it.branchId }
        when {
            input.me.profile_completion_required -> GateDecision(GateRoute.Details, null)
            input.target != null && input.target in usable -> GateDecision(GateRoute.Home, input.target)
            input.current != null && !input.fresh && input.current in usable -> GateDecision(GateRoute.Home, input.current)
            else -> when (val entry = branchEntry(options, input.lastBranchId, input.pilotBranchId, input.fresh)) {
                is BranchEntry.Enter -> GateDecision(GateRoute.Home, entry.branchId)
                is BranchEntry.Choose -> GateDecision(GateRoute.Chooser, null)
                BranchEntry.None -> GateDecision(GateRoute.Pending, input.pilotBranchId)
            }
        }
    }
}

fun nextRoute(input: GateInput): GateRoute = nextGate(input).route

/** chain_admin down to trainer: the order that picks the default acting role. */
val STAFF_ORDER: List<ActingRole> = listOf(
    ActingRole.chain_admin,
    ActingRole.area_manager,
    ActingRole.manager,
    ActingRole.vice_manager,
    ActingRole.fitness_manager,
    ActingRole.receptionist,
    ActingRole.consultant,
    ActingRole.trainer,
)

/** The roles this account holds at one branch: `member` when admitted, then each known staff role. */
fun rolesAt(me: Me, branchId: String): List<ActingRole> {
    val branch = me.branches.firstOrNull { it.branch_id == branchId } ?: return emptyList()
    val roles = mutableListOf<ActingRole>()
    // The admission enum is open: any value other than `admitted` is not admitted.
    if (branch.admission == Admission.ADMITTED) roles += ActingRole.member
    // A staff phone that does not match (`staff_phone_ok == false`; absent reads as ok) drops the staff roles, not `member`.
    if (branch.staff_phone_ok == false) return roles
    for (r in branch.staff_roles) {
        val known = STAFF_ORDER.firstOrNull { it.wire == r.value }
        if (known != null) roles += known
    }
    return roles
}

/** manager, receptionist, consultant, trainer, otherwise member. */
fun defaultRole(roles: List<ActingRole>): ActingRole? =
    STAFF_ORDER.firstOrNull { it in roles } ?: if (ActingRole.member in roles) ActingRole.member else null

/** The stored choice when it is still held, otherwise the default. */
fun resolveActingRole(roles: List<ActingRole>, stored: ActingRole?): ActingRole? =
    if (stored != null && stored in roles) stored else defaultRole(roles)
