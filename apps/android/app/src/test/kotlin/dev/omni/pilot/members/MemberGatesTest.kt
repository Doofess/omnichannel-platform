package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.requests.requestPowers
import dev.omni.pilot.staff.fullPowers
import dev.omni.pilot.staff.rolePermissions
import dev.omni.pilot.staff.staffPowers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MemberGatesTest {
    private val none = MemberGates(
        canReassign = false, canSeeConsultant = false, canChangeConsultant = false, canLink = false, canUnlink = false,
        canBook = false, canStand = false, canAdd = emptySet(), canExtend = false,
    )

    private val ownTrainee = MemberPageFixtures.member(trainer = "s1")
    private val otherTrainee = MemberPageFixtures.member(trainer = "s2")

    /** The gates of [role] under its full permission entry, minus [without] plus [with]. */
    private fun gates(
        role: ActingRole, member: dev.omni.pilot.api.model.Member, own: String?, with: Set<String> = emptySet(), without: Set<String> = emptySet(),
        give: Boolean = false, ask: Boolean = false,
    ): MemberGates {
        val perms = (rolePermissions(role) - without - "credits.grant_free_workout" - "credits.request_free_workout") + with +
            (if (give) setOf("credits.grant_free_workout") else emptySet()) + (if (ask) setOf("credits.request_free_workout") else emptySet())
        return memberGates(role, member, own, staffPowers(perms, role), "members.couples" in perms, requestPowers(perms))
    }

    private val family = listOf(ActingRole.manager, ActingRole.vice_manager, ActingRole.fitness_manager, ActingRole.area_manager, ActingRole.chain_admin)

    @Test fun `gates for every role`() {
        assertEquals("a member reaches nothing", none, gates(ActingRole.member, ownTrainee, null, with = setOf("members.couples", "packages.sell")))
        assertEquals(
            "a trainer on their own trainee",
            none.copy(canBook = true, canStand = true, canEditNames = true),
            gates(ActingRole.trainer, ownTrainee, "s1"),
        )
        assertEquals(
            "a trainer on another trainer's trainee",
            none,
            gates(ActingRole.trainer, otherTrainee, "s1"),
        )
        assertEquals(
            "a trainer with no card",
            none,
            gates(ActingRole.trainer, ownTrainee, null),
        )
        assertEquals(
            "a consultant",
            none.copy(
                canReassign = true, canSeeConsultant = true, canChangeConsultant = true, canLink = true, canUnlink = true,
                canBook = true, canAdd = setOf("counselling", "personal"), canEditNames = true,
            ),
            gates(ActingRole.consultant, ownTrainee, "c1"),
        )
        assertEquals(
            "a receptionist",
            none.copy(canSeeConsultant = true, canChangeConsultant = true, canBook = true, canAdd = setOf("counselling"), canEditNames = true),
            gates(ActingRole.receptionist, ownTrainee, null),
        )
        assertEquals(
            "a manager",
            MemberGates(
                canReassign = true, canSeeConsultant = true, canChangeConsultant = true, canLink = true, canUnlink = true,
                canBook = true, canStand = true, canAdd = setOf("counselling", "personal"),
                canExtend = true, canSetActivity = true, canEditClientNumber = true, canEditNames = true,
            ),
            gates(ActingRole.manager, ownTrainee, null),
        )
    }

    @Test fun `link and unlink follow members couples and a personal package follows packages sell`() {
        for (role in listOf(ActingRole.consultant, ActingRole.manager, ActingRole.vice_manager)) {
            val on = gates(role, ownTrainee, "s1")
            assertTrue("$role link", on.canLink && on.canUnlink)
            assertTrue("$role personal", "personal" in on.canAdd)
            val off = gates(role, ownTrainee, "s1", without = setOf("members.couples", "packages.sell"))
            assertFalse("$role link", off.canLink || off.canUnlink)
            assertFalse("$role personal", "personal" in off.canAdd)
        }
        val receptionist = gates(ActingRole.receptionist, ownTrainee, null)
        assertEquals(setOf("counselling"), receptionist.canAdd)
        assertFalse(receptionist.canLink)
        // Selling and linking are separate permissions.
        assertTrue(gates(ActingRole.consultant, ownTrainee, null, without = setOf("packages.sell")).canLink)
        assertFalse("personal" in gates(ActingRole.consultant, ownTrainee, null, without = setOf("packages.sell")).canAdd)
    }

    @Test fun `every manager-family role gets the member page powers of the manager, for any trainer`() {
        for (role in family) {
            val g = gates(role, otherTrainee, "s1")
            assertTrue("$role reassign", g.canReassign)
            assertTrue("$role consultant", g.canSeeConsultant && g.canChangeConsultant)
            assertTrue("$role standing", g.canStand)
            assertTrue("$role extend", g.canExtend)
            assertEquals("$role add", setOf("counselling", "personal"), g.canAdd)
            assertTrue("$role book", g.canBook)
        }
    }

    @Test fun `the gates read the permission list, not the role name`() {
        // Each gate is off when its permission is taken from a manager and on when given to a trainer.
        assertFalse(gates(ActingRole.manager, ownTrainee, null, without = setOf("members.reassign_trainer")).canReassign)
        assertTrue(gates(ActingRole.trainer, otherTrainee, "s1", with = setOf("members.reassign_trainer")).canReassign)
        assertFalse(gates(ActingRole.manager, ownTrainee, null, without = setOf("packages.extend_expiry")).canExtend)
        assertTrue(gates(ActingRole.trainer, otherTrainee, "s1", with = setOf("packages.extend_expiry")).canExtend)
        assertFalse(gates(ActingRole.manager, ownTrainee, null, without = setOf("standing.manage_any")).canStand)
        assertTrue(gates(ActingRole.trainer, otherTrainee, "s1", with = setOf("standing.manage_any")).canStand)
        assertFalse(gates(ActingRole.vice_manager, ownTrainee, null, without = setOf("appointments.manage_consultant_meetings")).canChangeConsultant)
        assertTrue(gates(ActingRole.trainer, otherTrainee, "s1", with = setOf("packages.sell_counselling")).canAdd.contains("counselling"))
    }

    @Test fun `a consultant keeps the consultant row without any permission, but not standing or extend`() {
        val g = memberGates(ActingRole.consultant, ownTrainee, null, staffPowers(setOf("members.reassign_trainer"), ActingRole.consultant), false, requestPowers(emptySet()))
        assertTrue(g.canSeeConsultant && g.canChangeConsultant)
        assertFalse(g.canStand || g.canExtend)
    }

    @Test fun `the account gates follow the two permissions`() {
        val both = setOf("members.sessions_revoke", "accounts.recover")
        val g = memberGates(ActingRole.manager, ownTrainee, null, staffPowers(both, ActingRole.manager), false, requestPowers(emptySet()))
        assertTrue(g.canRevokeSessions && g.canRecover)
        val h = memberGates(ActingRole.manager, ownTrainee, null, staffPowers(emptySet(), ActingRole.manager), false, requestPowers(emptySet()))
        assertFalse(h.canRevokeSessions || h.canRecover)
        val m = memberGates(ActingRole.member, ownTrainee, null, staffPowers(both, ActingRole.member), false, requestPowers(emptySet()))
        assertFalse(m.canRevokeSessions || m.canRecover)
    }

    @Test fun `standing times need an assigned trainer`() {
        assertFalse(gates(ActingRole.manager, MemberPageFixtures.member(trainer = null), null).canStand)
    }

    @Test fun `an inactive member cannot be booked by anyone`() {
        val inactive = MemberPageFixtures.member(active = false)
        for (role in ActingRole.entries) {
            assertFalse("$role", gates(role, inactive, "s1").canBook)
        }
    }

    @Test fun `a member whose membership expired gets no link, a linked one is unchanged`() {
        val expired = MemberPageFixtures.member(active = true, bookable = false)
        assertFalse(gates(ActingRole.manager, expired, null).canLink)
        assertTrue(gates(ActingRole.manager, MemberPageFixtures.member(), null).canLink)
        val linked = MemberPageFixtures.member(active = true, bookable = false, partner = "m2" to "Lior")
        assertTrue(gates(ActingRole.manager, linked, null).canUnlink)
    }

    @Test fun `canSetActivity follows setsActivity and canEditClientNumber follows editsClientNumber`() {
        for (role in family - ActingRole.fitness_manager) {
            val g = gates(role, ownTrainee, "s1")
            assertTrue("$role activity", g.canSetActivity)
            assertTrue("$role client number", g.canEditClientNumber)
        }
        // The fitness manager holds neither permission.
        val fitness = gates(ActingRole.fitness_manager, ownTrainee, "s1")
        assertFalse(fitness.canSetActivity || fitness.canEditClientNumber)
        // The two gates are separate permissions.
        val activityOnly = gates(ActingRole.manager, ownTrainee, null, without = setOf("members.edit_client_number"))
        assertTrue(activityOnly.canSetActivity)
        assertFalse(activityOnly.canEditClientNumber)
        val numberOnly = gates(ActingRole.manager, ownTrainee, null, without = setOf("members.activity"))
        assertFalse(numberOnly.canSetActivity)
        assertTrue(numberOnly.canEditClientNumber)
        // Taken from a manager and given to a trainer: the permission list decides, not the role name.
        val trainer = gates(ActingRole.trainer, ownTrainee, "s1", with = setOf("members.activity", "members.edit_client_number"))
        assertTrue(trainer.canSetActivity && trainer.canEditClientNumber)
        // A member role never reaches either.
        val member = gates(ActingRole.member, ownTrainee, null, with = setOf("members.activity", "members.edit_client_number"))
        assertFalse(member.canSetActivity || member.canEditClientNumber)
        for (role in listOf(ActingRole.receptionist, ActingRole.consultant)) {
            val g = gates(role, ownTrainee, null)
            assertFalse("$role", g.canSetActivity || g.canEditClientNumber)
        }
    }

    @Test fun `member never edits names`() {
        // A member role never reaches the gate, even holding the permission.
        assertFalse(gates(ActingRole.member, ownTrainee, null, with = setOf("members.edit_names")).canEditNames)
        // Nor does staff on their own member record (own-id match).
        val perms = rolePermissions(ActingRole.manager)
        val own = memberGates(ActingRole.manager, ownTrainee, null, staffPowers(perms, ActingRole.manager), false, requestPowers(perms), ownMemberId = ownTrainee.id)
        assertFalse(own.canEditNames)
        val other = memberGates(ActingRole.manager, ownTrainee, null, staffPowers(perms, ActingRole.manager), false, requestPowers(perms), ownMemberId = "someone-else")
        assertTrue(other.canEditNames)
    }

    @Test fun `trainer edits trainee names`() {
        assertTrue(gates(ActingRole.trainer, ownTrainee, "s1").canEditNames)
        assertFalse("another trainer's trainee", gates(ActingRole.trainer, otherTrainee, "s1").canEditNames)
        assertFalse("a trainer with no card", gates(ActingRole.trainer, ownTrainee, null).canEditNames)
        assertFalse(gates(ActingRole.trainer, ownTrainee, "s1", without = setOf("members.edit_names")).canEditNames)
        for (role in listOf(ActingRole.consultant, ActingRole.receptionist) + family) assertTrue("$role", gates(role, ownTrainee, null).canEditNames)
    }

    @Test fun `a giver gives and never asks, an asker asks, a member role gets neither`() {
        val manager = gates(ActingRole.manager, ownTrainee, null, give = true, ask = true)
        assertTrue(manager.canGiveFree)
        assertFalse("a role that can give does not ask", manager.canAskFree)
        for (role in listOf(ActingRole.trainer, ActingRole.consultant, ActingRole.receptionist)) {
            val g = gates(role, ownTrainee, "s1", ask = true)
            assertTrue("$role asks", g.canAskFree)
            assertFalse("$role does not give", g.canGiveFree)
        }
        val member = gates(ActingRole.member, ownTrainee, null, give = true, ask = true)
        assertFalse(member.canGiveFree || member.canAskFree)
    }

    @Test fun `free workout gates ignore bookable and the trainer`() {
        val inactive = MemberPageFixtures.member(trainer = null, active = false)
        assertTrue(gates(ActingRole.manager, inactive, null, give = true).canGiveFree)
        assertTrue(gates(ActingRole.receptionist, inactive, null, ask = true).canAskFree)
        // A trainer asks for a member who is not their trainee, too.
        assertTrue(gates(ActingRole.trainer, otherTrainee, "s1", ask = true).canAskFree)
        assertFalse(gates(ActingRole.trainer, ownTrainee, "s1").canAskFree)
    }

    @Test fun no_revoke_or_number_change_on_the_actors_own_member_record() {
        val perms = setOf("members.sessions_revoke", "accounts.recover")
        val staff = staffPowers(perms, ActingRole.manager)
        val member = MemberPageFixtures.member()
        val other = memberGates(ActingRole.manager, member, null, staff, false, requestPowers(perms), ownMemberId = "someone-else")
        assertTrue(other.canRevokeSessions && other.canRecover)
        val own = memberGates(ActingRole.manager, member, null, staff, false, requestPowers(perms), ownMemberId = member.id)
        assertFalse(own.canRevokeSessions)
        assertFalse(own.canRecover)
    }
}
