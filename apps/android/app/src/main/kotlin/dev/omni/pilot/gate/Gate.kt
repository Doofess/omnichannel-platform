package dev.omni.pilot.gate

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Admission
import dev.omni.pilot.api.model.Me

/** What the gate knows: no session, an account read, or an account read that failed. */
sealed interface GateInput {
    data object NoSession : GateInput

    data class Loaded(val me: Me, val pilotBranchId: String) : GateInput

    data object MeFailed : GateInput
}

enum class GateRoute { PhoneSignIn, Details, Pending, Home, Retry }

/**
 * Phone sign-in (one route for the phone, the code and, later, the desk ticket), details form, admission, home. A session
 * means a verified phone, so the gate reads neither the phone nor a desk request from `me`.
 */
fun nextRoute(input: GateInput): GateRoute = when (input) {
    GateInput.NoSession -> GateRoute.PhoneSignIn
    GateInput.MeFailed -> GateRoute.Retry
    is GateInput.Loaded -> {
        val me = input.me
        when {
            me.profile_completion_required -> GateRoute.Details
            rolesAt(me, input.pilotBranchId).isEmpty() -> GateRoute.Pending
            else -> GateRoute.Home
        }
    }
}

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
