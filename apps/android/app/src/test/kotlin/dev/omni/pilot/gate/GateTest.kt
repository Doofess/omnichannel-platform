package dev.omni.pilot.gate

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Admission
import dev.omni.pilot.api.model.Language
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.api.model.MeBranch
import dev.omni.pilot.api.model.MeDeskVerification
import dev.omni.pilot.api.model.MeDeskVerificationState
import dev.omni.pilot.api.model.StaffRole
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class GateTest {
    private val branch = "branch-1"

    private fun branchEntry(id: String = branch, admission: String? = null, roles: List<StaffRole> = emptyList()) =
        MeBranch(branch_id = id, admission = admission?.let { Admission(it) }, staff_roles = roles)

    private fun me(
        phoneRequired: Boolean = false,
        profileRequired: Boolean = false,
        desk: MeDeskVerification? = null,
        branches: List<MeBranch> = listOf(branchEntry()),
    ) = Me(
        account_id = "a1",
        account_version = 1,
        language = Language.he,
        profile_completion_required = profileRequired,
        phone_verification_required = phoneRequired,
        desk_verification = desk,
        branches = branches,
        capabilities = emptyList(),
        passkey_enrollment_available = false,
    )

    private fun route(m: Me) = nextRoute(GateInput.Loaded(m, branch))

    private fun desk(state: MeDeskVerificationState) = MeDeskVerification(state = state, branch_id = branch)

    @Test fun `gate - no session goes to sign-in`() {
        assertEquals(GateRoute.SignIn, nextRoute(GateInput.NoSession))
    }

    @Test fun `gate - phone verification comes first`() {
        val m = me(phoneRequired = true, profileRequired = true, branches = listOf(branchEntry(admission = "admitted")))
        assertEquals(GateRoute.Phone, route(m))
    }

    @Test fun `gate - an open desk request goes to desk pending, no request to the phone screen`() {
        assertEquals(GateRoute.DeskPending, route(me(phoneRequired = true, desk = desk(MeDeskVerificationState.OPEN))))
        assertEquals(GateRoute.Phone, route(me(phoneRequired = true)))
    }

    @Test fun `gate - a declined or expired desk request keeps the phone screen`() {
        assertEquals(GateRoute.Phone, route(me(phoneRequired = true, desk = desk(MeDeskVerificationState.DECLINED))))
        assertEquals(GateRoute.Phone, route(me(phoneRequired = true, desk = desk(MeDeskVerificationState.EXPIRED))))
    }

    @Test fun `gate - profile completion comes after the phone and before admission`() {
        assertEquals(GateRoute.FormOfAddress, route(me(profileRequired = true, branches = listOf(branchEntry(admission = "admitted")))))
        assertEquals(GateRoute.FormOfAddress, route(me(profileRequired = true)))
    }

    @Test fun `gate - nothing at the pilot branch goes to pending`() {
        assertEquals(GateRoute.Pending, route(me()))
        assertEquals(GateRoute.Pending, route(me(branches = emptyList())))
    }

    @Test fun `gate - a different branch admitted goes to pending`() {
        assertEquals(GateRoute.Pending, route(me(branches = listOf(branchEntry(id = "other", admission = "admitted")))))
    }

    @Test fun `gate - pending and revoked admission go to pending`() {
        assertEquals(GateRoute.Pending, route(me(branches = listOf(branchEntry(admission = "pending")))))
        assertEquals(GateRoute.Pending, route(me(branches = listOf(branchEntry(admission = "revoked")))))
    }

    @Test fun `gate - unknown admission value sends to pending`() {
        assertEquals(GateRoute.Pending, route(me(branches = listOf(branchEntry(admission = "paused")))))
    }

    @Test fun `gate - an admitted member goes home`() {
        assertEquals(GateRoute.Home, route(me(branches = listOf(branchEntry(admission = "admitted")))))
    }

    @Test fun `gate - staff with a verified phone go home, without one to the phone screen`() {
        val staff = listOf(branchEntry(roles = listOf(StaffRole.MANAGER)))
        assertEquals(GateRoute.Home, route(me(branches = staff)))
        assertEquals(GateRoute.Phone, route(me(phoneRequired = true, branches = staff)))
    }

    @Test fun `gate - a staff role only goes home`() {
        assertEquals(GateRoute.Home, route(me(branches = listOf(branchEntry(roles = listOf(StaffRole.RECEPTIONIST))))))
    }

    @Test fun `gate - an unknown staff role alone does not open the app`() {
        assertEquals(GateRoute.Pending, route(me(branches = listOf(branchEntry(roles = listOf(StaffRole("janitor")))))))
    }

    @Test fun `gate - me failed goes to retry`() {
        assertEquals(GateRoute.Retry, nextRoute(GateInput.MeFailed))
    }

    @Test fun `rolesAt lists member for an admitted account then the staff roles`() {
        val m = me(branches = listOf(branchEntry(admission = "admitted", roles = listOf(StaffRole.TRAINER))))
        assertEquals(listOf(ActingRole.member, ActingRole.trainer), rolesAt(m, branch))
    }

    @Test fun `rolesAt keeps a vice manager and defaultRole prefers manager over vice manager`() {
        val m = me(branches = listOf(branchEntry(roles = listOf(StaffRole.VICE_MANAGER))))
        assertEquals(listOf(ActingRole.vice_manager), rolesAt(m, branch))
        assertEquals(ActingRole.manager, defaultRole(listOf(ActingRole.vice_manager, ActingRole.manager)))
        assertEquals(ActingRole.chain_admin, defaultRole(listOf(ActingRole.manager, ActingRole.chain_admin, ActingRole.area_manager)))
        assertEquals(ActingRole.fitness_manager, defaultRole(listOf(ActingRole.receptionist, ActingRole.fitness_manager)))
    }

    @Test fun `rolesAt is empty for a missing branch entry and ignores unknown staff roles`() {
        assertEquals(emptyList<ActingRole>(), rolesAt(me(branches = emptyList()), branch))
        val m = me(branches = listOf(branchEntry(roles = listOf(StaffRole.TRAINER, StaffRole("janitor")))))
        assertEquals(listOf(ActingRole.trainer), rolesAt(m, branch))
    }

    @Test fun `defaultRole prefers manager over the lower staff roles and member last`() {
        assertEquals(ActingRole.manager, defaultRole(listOf(ActingRole.member, ActingRole.trainer, ActingRole.manager)))
        assertEquals(ActingRole.consultant, defaultRole(listOf(ActingRole.member, ActingRole.trainer, ActingRole.consultant)))
        assertEquals(ActingRole.member, defaultRole(listOf(ActingRole.member)))
        assertNull(defaultRole(emptyList()))
    }

    @Test fun `resolveActingRole keeps a stored role that is still held`() {
        val roles = listOf(ActingRole.member, ActingRole.trainer)
        assertEquals(ActingRole.member, resolveActingRole(roles, ActingRole.member))
        assertEquals(ActingRole.trainer, resolveActingRole(roles, ActingRole.manager))
        assertEquals(ActingRole.trainer, resolveActingRole(roles, null))
    }
}
