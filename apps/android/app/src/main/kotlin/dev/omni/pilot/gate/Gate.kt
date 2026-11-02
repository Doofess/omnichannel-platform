package dev.omni.pilot.gate

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Admission
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.api.model.MeDeskVerificationState

/** What the gate knows: no session, an account read, or an account read that failed. */
sealed interface GateInput {
    data object NoSession : GateInput

    data class Loaded(val me: Me, val pilotBranchId: String) : GateInput

    data object MeFailed : GateInput
}

enum class GateRoute { SignIn, DeskPending, Phone, FormOfAddress, Pending, Home, Retry }

/** The order of `apps/mobile/src/gate.ts`: sign-in, phone (or its desk request), profile, admission, home. */
fun nextRoute(input: GateInput): GateRoute = when (input) {
    GateInput.NoSession -> GateRoute.SignIn
    GateInput.MeFailed -> GateRoute.Retry
    is GateInput.Loaded -> {
        val me = input.me
        when {
            me.phone_verification_required ->
                if (me.desk_verification?.state == MeDeskVerificationState.OPEN) GateRoute.DeskPending else GateRoute.Phone
            me.profile_completion_required -> GateRoute.FormOfAddress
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
