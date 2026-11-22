package dev.omni.pilot.staff

import dev.omni.pilot.api.ActingRole
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// The cases of packages/client-core/test/staff.test.ts, one for one. The permission sets below are ROLE_PERMISSIONS of
// packages/booking-domain/src/roles.ts (derived here from its GRANTS table).
class StaffRulesTest {
    private val family = listOf("manager", "vice_manager", "fitness_manager", "area_manager", "chain_admin")
    private val familyNoFitness = listOf("manager", "vice_manager", "area_manager", "chain_admin")
    private val all = listOf("trainer", "consultant", "receptionist") + family
    private val grants: Map<String, List<String>> = mapOf(
        "appointments.manage_workouts" to family,
        "appointments.manage_consultant_meetings" to listOf("receptionist") + family,
        "appointments.correct_after_start" to family,
        "credits.cancel_no_charge" to listOf("manager", "area_manager", "chain_admin"),
        "credits.request_no_charge" to listOf("trainer", "consultant", "vice_manager", "fitness_manager"),
        "credits.grant_free_workout" to family,
        "credits.request_free_workout" to listOf("trainer", "consultant", "receptionist"),
        "requests.decide_free_workout" to family,
        "requests.decide_no_charge" to listOf("manager", "area_manager", "chain_admin"),
        "packages.sell" to listOf("consultant") + family,
        "packages.sell_counselling" to listOf("consultant", "receptionist") + family,
        "packages.extend_expiry" to family,
        "price_list.read" to listOf("consultant", "receptionist") + family,
        "price_list.edit" to listOf("chain_admin"),
        "history.read_amounts" to listOf("consultant", "receptionist") + family,
        "history.read_counts" to listOf("trainer", "consultant", "receptionist") + family,
        "reports.branch_totals" to family,
        "members.register" to listOf("receptionist") + familyNoFitness,
        "members.edit_client_number" to familyNoFitness,
        "members.edit_names" to all,
        "members.reassign_trainer" to listOf("consultant") + family,
        "members.couples" to listOf("consultant") + family,
        "members.activity" to familyNoFitness,
        "members.admission" to familyNoFitness,
        "members.desk_verify" to listOf("receptionist") + familyNoFitness,
        "availability.manage_any" to family,
        "standing.manage_any" to family,
        "branch.hours_and_info" to familyNoFitness,
        "catalog.manage" to familyNoFitness,
        "import.approve" to familyNoFitness,
        "staff.admin" to familyNoFitness,
        "staff.grant_branch_manager" to listOf("area_manager", "chain_admin"),
        "members.sessions_revoke" to familyNoFitness,
        "staff.sessions_revoke" to familyNoFitness,
        "accounts.recover" to familyNoFitness,
    )

    private fun perms(role: String): Set<String> = grants.filterValues { role in it }.keys
    private fun powers(role: ActingRole) = staffPowers(perms(role.wire), role)
    private val staffRoles = ActingRole.values().filter { it != ActingRole.member }

    // ---- staffPowers ----

    @Test fun `vice manager literal answers`() {
        val p = powers(ActingRole.vice_manager)
        assertTrue(p.deskVerify && p.editBranchInfo && p.manageWorkouts && p.correctAfterStart && p.handlesConsultants && p.staffAdmin)
        assertFalse(p.meetingsOnly)
    }

    @Test fun `fitness manager literal answers`() {
        val p = powers(ActingRole.fitness_manager)
        assertTrue(p.manageWorkouts && p.correctAfterStart && p.handlesConsultants)
        assertFalse(p.deskVerify || p.editBranchInfo || p.meetingsOnly || p.staffAdmin)
    }

    @Test fun `receptionist literal answers`() {
        val p = powers(ActingRole.receptionist)
        assertTrue(p.deskVerify && p.meetingsOnly && p.handlesConsultants)
        assertFalse(p.editBranchInfo || p.manageWorkouts || p.correctAfterStart || p.staffAdmin)
    }

    @Test fun `consultant literal answers`() {
        val p = powers(ActingRole.consultant)
        assertTrue(p.handlesConsultants)
        assertFalse(p.deskVerify || p.editBranchInfo || p.manageWorkouts || p.correctAfterStart || p.meetingsOnly || p.staffAdmin)
    }

    @Test fun `trainer literal answers`() {
        val p = powers(ActingRole.trainer)
        assertFalse(p.deskVerify || p.editBranchInfo || p.manageWorkouts || p.correctAfterStart || p.meetingsOnly || p.handlesConsultants || p.staffAdmin)
    }

    @Test fun `edits names follows members edit_names, and staff admin on a staff row`() {
        for (role in staffRoles) {
            val p = powers(role)
            assertTrue(role.wire, p.editsNames)
            assertEquals(role.wire, p.staffAdmin, role.wire in familyNoFitness)
        }
        assertFalse(staffPowers(emptySet(), ActingRole.trainer).editsNames)
        assertTrue(staffPowers(setOf("members.edit_names"), ActingRole.trainer).editsNames)
    }

    @Test fun `registers members is the D466 roles only`() {
        for (role in staffRoles) assertEquals(role.wire, role.wire == "receptionist" || role.wire in familyNoFitness, powers(role).registersMembers)
        assertFalse(powers(ActingRole.trainer).registersMembers)
        assertFalse(powers(ActingRole.fitness_manager).registersMembers)
        assertFalse(staffPowers(emptySet(), ActingRole.manager).registersMembers)
    }

    @Test fun `every other boolean equals the permission for all eight roles`() {
        for (role in staffRoles) {
            val ps = perms(role.wire)
            val p = staffPowers(ps, role)
            fun has(x: String) = x in ps
            val n = role.wire
            assertEquals(n, has("appointments.manage_workouts"), p.manageWorkouts)
            assertEquals(n, has("appointments.manage_consultant_meetings"), p.manageConsultantMeetings)
            assertEquals(n, has("appointments.correct_after_start"), p.correctAfterStart)
            assertEquals(n, has("branch.hours_and_info"), p.editBranchInfo)
            assertEquals(n, has("members.desk_verify"), p.deskVerify)
            assertEquals(n, has("members.reassign_trainer"), p.reassignsTrainer)
            assertEquals(n, has("members.activity"), p.setsActivity)
            assertEquals(n, has("members.edit_client_number"), p.editsClientNumber)
            assertEquals(n, has("members.edit_names"), p.editsNames)
            assertEquals(n, has("members.register"), p.registersMembers)
            assertEquals(n, has("packages.sell"), p.sellsPersonal)
            assertEquals(n, has("packages.sell_counselling"), p.sellsCounselling)
            assertEquals(n, has("packages.extend_expiry"), p.extendsExpiry)
            assertEquals(n, has("standing.manage_any"), p.managesStanding)
            assertEquals(n, has("availability.manage_any"), p.managesAvailability)
            assertEquals(n, has("staff.admin"), p.staffAdmin)
            assertEquals(n, has("staff.grant_branch_manager"), p.grantBranchManager)
            assertEquals(n, has("members.sessions_revoke"), p.revokesMemberSessions)
            assertEquals(n, has("staff.sessions_revoke"), p.revokesStaffSessions)
            assertEquals(n, has("accounts.recover"), p.recoversAccounts)
            assertEquals(n, p.manageWorkouts || p.manageConsultantMeetings, p.seesAllProviders)
            assertEquals(n, role == ActingRole.consultant || has("appointments.manage_consultant_meetings"), p.handlesConsultants)
            assertEquals(n, role == ActingRole.receptionist, p.meetingsOnly)
        }
    }

    @Test fun `the account powers follow their permissions and never the fitness manager role name`() {
        val p = powers(ActingRole.manager)
        assertTrue(p.revokesMemberSessions && p.revokesStaffSessions && p.recoversAccounts)
        val f = powers(ActingRole.fitness_manager)
        assertFalse(f.revokesMemberSessions || f.revokesStaffSessions || f.recoversAccounts)
        val only = staffPowers(setOf("accounts.recover"), ActingRole.trainer)
        assertTrue(only.recoversAccounts)
        assertFalse(only.revokesMemberSessions || only.revokesStaffSessions)
    }

    @Test fun `no permissions give all false, a consultant included`() {
        val none = staffPowers(emptySet(), ActingRole.consultant)
        assertEquals(staffPowers(emptySet(), ActingRole.trainer), none)
        assertFalse(none.handlesConsultants || none.seesAllProviders || none.staffAdmin)
    }

    // ---- isStaff ----

    @Test fun `member is not staff`() {
        assertFalse(ActingRole.member.isStaff())
        assertTrue(ActingRole.trainer.isStaff())
    }

    // ---- grantableRoles ----

    @Test fun `grantable roles follow mayGrant in staff order`() {
        val order = listOf("chain_admin", "area_manager", "manager", "vice_manager", "fitness_manager", "receptionist", "consultant", "trainer")
        val rank = mapOf("chain_admin" to 5, "area_manager" to 4, "manager" to 3, "vice_manager" to 2)
        fun r(x: String) = rank[x] ?: 1
        for (role in staffRoles) {
            val expected = order.filter { target ->
                when (target) {
                    "area_manager", "chain_admin" -> false
                    "manager" -> "staff.grant_branch_manager" in perms(role.wire)
                    else -> "staff.admin" in perms(role.wire) && r(target) <= r(role.wire)
                }
            }
            val got = grantableRoles(role).map { it.wire }
            assertEquals(role.wire, expected, got)
            assertFalse("area_manager" in got || "chain_admin" in got)
            assertEquals(role.wire, role == ActingRole.area_manager || role == ActingRole.chain_admin, "manager" in got)
        }
    }

    @Test fun `member grants nothing`() = assertEquals(emptyList<ActingRole>(), grantableRoles(ActingRole.member))

    // ---- outranks ----

    @Test fun `outranks compares the highest known role`() {
        assertTrue(outranks(listOf("manager"), ActingRole.vice_manager))
        assertFalse(outranks(listOf("trainer", "vice_manager"), ActingRole.vice_manager))
        assertFalse(outranks(listOf("coach"), ActingRole.trainer))
    }

    // ---- mayGrantAll ----

    @Test fun `the access switch needs every role of the row to be grantable by the acting role`() {
        assertFalse(mayGrantAll(listOf("manager"), ActingRole.manager))
        assertTrue(mayGrantAll(listOf("trainer", "consultant"), ActingRole.manager))
        assertTrue(mayGrantAll(listOf("manager", "trainer"), ActingRole.area_manager))
        assertFalse(mayGrantAll(listOf("area_manager"), ActingRole.area_manager))
        assertFalse(mayGrantAll(listOf("coach"), ActingRole.manager))
    }

    // ---- roleDiff and sortRoles ----

    @Test fun `role diff lists added and removed roles`() {
        assertEquals(listOf("consultant") to emptyList<String>(), roleDiff(listOf("trainer"), listOf("trainer", "consultant")))
        assertEquals(emptyList<String>() to listOf("trainer"), roleDiff(listOf("trainer", "receptionist"), listOf("receptionist")))
    }

    @Test fun `sort roles puts unknown names last`() {
        assertEquals(listOf("manager", "consultant", "trainer", "coach"), sortRoles(listOf("trainer", "coach", "manager", "consultant")))
    }

    // ---- mayHandoff and mayStandSeries ----

    @Test fun `hand-off`() {
        assertTrue(mayHandoff(ActingRole.trainer, powers(ActingRole.trainer)))
        assertTrue(mayHandoff(ActingRole.vice_manager, powers(ActingRole.vice_manager)))
        assertFalse(mayHandoff(ActingRole.receptionist, powers(ActingRole.receptionist)))
    }

    @Test fun `standing series`() {
        val t = powers(ActingRole.trainer)
        val v = powers(ActingRole.vice_manager)
        assertTrue(mayStandSeries(t, ActingRole.trainer, "s1", "s1"))
        assertFalse(mayStandSeries(t, ActingRole.trainer, "s1", "s2"))
        assertTrue(mayStandSeries(v, ActingRole.vice_manager, "s1", "s2"))
        assertFalse(mayStandSeries(v, ActingRole.vice_manager, "s1", null))
    }
}
