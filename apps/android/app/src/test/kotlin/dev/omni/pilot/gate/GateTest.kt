package dev.omni.pilot.gate

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Admission
import dev.omni.pilot.api.model.Language
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.api.model.MeBranch
import dev.omni.pilot.api.model.StaffRole
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class GateTest {
    private val branch = "branch-1"

    private fun branchEntry(id: String = branch, admission: String? = null, roles: List<StaffRole> = emptyList()) =
        MeBranch(branch_id = id, admission = admission?.let { Admission(it) }, staff_roles = roles)

    private fun me(
        profileRequired: Boolean = false,
        branches: List<MeBranch> = listOf(branchEntry()),
    ) = Me(
        account_id = "a1",
        account_version = 1,
        language = Language.he,
        profile_completion_required = profileRequired,
        verified_phone_e164 = "+972501234567",
        branches = branches,
        capabilities = emptyList(),
        passkey_enrollment_available = false,
        pin_set = false,
        details = null,
    )

    private fun route(m: Me) = nextRoute(GateInput.Loaded(m, branch))

    @Test fun `no_session_routes_to_phone_sign_in`() {
        assertEquals(GateRoute.PhoneSignIn, nextRoute(GateInput.NoSession))
    }

    @Test fun `gate - profile completion comes after the phone and before admission`() {
        assertEquals(GateRoute.Details, route(me(profileRequired = true, branches = listOf(branchEntry(admission = "admitted")))))
        assertEquals(GateRoute.Details, route(me(profileRequired = true)))
    }

    @Test fun `profile_completion_required routes to Details`() {
        // The flag alone decides (details may be absent from the account); a staff member goes to the same route.
        assertEquals(GateRoute.Details, route(me(profileRequired = true, branches = listOf(branchEntry(roles = listOf(StaffRole.TRAINER))))))
        assertEquals(GateRoute.Home, route(me(profileRequired = false, branches = listOf(branchEntry(admission = "admitted")))))
    }

    @Test fun `gate - nothing at the pilot branch goes to pending`() {
        assertEquals(GateRoute.Pending, route(me()))
        assertEquals(GateRoute.Pending, route(me(branches = emptyList())))
    }

    @Test fun `gate - a different branch admitted goes home there`() {
        // Task 7: the build branch is only the fallback; a person with one usable branch enters it.
        assertEquals(GateDecision(GateRoute.Home, "other"), nextGate(GateInput.Loaded(me(branches = listOf(branchEntry(id = "other", admission = "admitted"))), branch)))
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

    @Test fun `gate - staff go home`() {
        assertEquals(GateRoute.Home, route(me(branches = listOf(branchEntry(roles = listOf(StaffRole.MANAGER))))))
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

    @Test fun `rolesAt drops staff roles where staff_phone_ok is false`() {
        val admitted = MeBranch(branch_id = branch, admission = Admission("admitted"), staff_roles = listOf(StaffRole.TRAINER), staff_phone_ok = false)
        assertEquals(listOf(ActingRole.member), rolesAt(me(branches = listOf(admitted)), branch))
        val ok = admitted.copy(staff_phone_ok = true)
        assertEquals(listOf(ActingRole.member, ActingRole.trainer), rolesAt(me(branches = listOf(ok)), branch))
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

    // ---- Task 7: the branch decision ----

    private fun usable(id: String) = MeBranch(branch_id = id, admission = Admission("admitted"), staff_roles = emptyList())
    private fun signedOut(id: String) = usable(id).copy(signed_out = true)

    private fun gate(
        branches: List<MeBranch>,
        current: String? = null,
        last: String? = null,
        fresh: Boolean = false,
        target: String? = null,
        profileRequired: Boolean = false,
    ) = nextGate(GateInput.Loaded(me(profileRequired = profileRequired, branches = branches), branch, current, last, fresh, target))

    @Test fun `fresh sign-in with two usable branches - Chooser`() {
        // Even with a last-used branch: a fresh sign-in always asks.
        assertEquals(GateDecision(GateRoute.Chooser, null), gate(listOf(usable("b1"), usable("b2")), last = "b2", fresh = true))
    }

    @Test fun `cold start with a usable last branch - Home there`() {
        assertEquals(GateDecision(GateRoute.Home, "b2"), gate(listOf(usable("b1"), usable("b2")), last = "b2"))
    }

    @Test fun `last branch signed out, two usable - Chooser`() {
        assertEquals(GateDecision(GateRoute.Chooser, null), gate(listOf(usable("b1"), usable("b2"), signedOut("b3")), last = "b3"))
    }

    @Test fun `one usable plus one signed out - Home there`() {
        assertEquals(GateDecision(GateRoute.Home, "b2"), gate(listOf(signedOut("b1"), usable("b2")), fresh = true))
    }

    @Test fun `a target after a reopen code - Home there`() {
        assertEquals(GateDecision(GateRoute.Home, "b2"), gate(listOf(usable("b1"), usable("b2")), last = "b1", fresh = true, target = "b2"))
        // A target that is still not usable is ignored: the fresh sign-in asks.
        assertEquals(GateDecision(GateRoute.Chooser, null), gate(listOf(usable("b1"), usable("b2"), signedOut("b3")), fresh = true, target = "b3"))
    }

    @Test fun `a refresh keeps the current branch`() {
        assertEquals(GateDecision(GateRoute.Home, "b2"), gate(listOf(usable("b1"), usable("b2")), current = "b2", last = "b1"))
        // A fresh sign-in does not keep a current branch of the session before.
        assertEquals(GateDecision(GateRoute.Chooser, null), gate(listOf(usable("b1"), usable("b2")), current = "b2", fresh = true))
    }

    @Test fun `no usable branch - Pending`() {
        assertEquals(GateDecision(GateRoute.Pending, branch), gate(emptyList()))
        assertEquals(GateDecision(GateRoute.Pending, branch), gate(listOf(signedOut("b1"))))
    }

    @Test fun `details come first and nextRoute is the route of nextGate`() {
        assertEquals(GateDecision(GateRoute.Details, null), gate(listOf(usable("b1"), usable("b2")), fresh = true, profileRequired = true))
        assertEquals(GateRoute.Chooser, nextRoute(GateInput.Loaded(me(branches = listOf(usable("b1"), usable("b2"))), branch, fresh = true)))
    }
}
