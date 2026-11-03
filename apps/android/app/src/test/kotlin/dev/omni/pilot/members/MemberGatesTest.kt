package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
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

    private fun gates(
        role: ActingRole, member: dev.omni.pilot.api.model.Member, own: String?, couples: Boolean = false, sell: Boolean = false,
        give: Boolean = false, ask: Boolean = false,
    ) = memberGates(role, member, own, mayCouples = couples, maySell = sell, mayGiveFree = give, mayAskFree = ask)

    @Test fun `gates for every role`() {
        assertEquals("a member reaches nothing", none, gates(ActingRole.member, ownTrainee, null, couples = true, sell = true))
        assertEquals(
            "a trainer on their own trainee",
            none.copy(canBook = true, canStand = true),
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
                canBook = true, canAdd = setOf("counselling", "personal"),
            ),
            gates(ActingRole.consultant, ownTrainee, "c1", couples = true, sell = true),
        )
        assertEquals(
            "a receptionist",
            none.copy(canSeeConsultant = true, canChangeConsultant = true, canBook = true, canAdd = setOf("counselling")),
            gates(ActingRole.receptionist, ownTrainee, null),
        )
        assertEquals(
            "a manager",
            MemberGates(
                canReassign = true, canSeeConsultant = true, canChangeConsultant = true, canLink = true, canUnlink = true,
                canBook = true, canStand = true, canAdd = setOf("counselling", "personal"),
                canExtend = true,
            ),
            gates(ActingRole.manager, ownTrainee, null, couples = true, sell = true),
        )
    }

    @Test fun `link and unlink follow mayCouples and a personal package follows maySell`() {
        for (role in listOf(ActingRole.consultant, ActingRole.manager, ActingRole.receptionist, ActingRole.trainer)) {
            val on = gates(role, ownTrainee, "s1", couples = true, sell = true)
            assertTrue("$role link", on.canLink && on.canUnlink)
            assertTrue("$role personal", "personal" in on.canAdd)
            val off = gates(role, ownTrainee, "s1", couples = false, sell = false)
            assertFalse("$role link", off.canLink || off.canUnlink)
            assertFalse("$role personal", "personal" in off.canAdd)
        }
        // A vice manager (the manager role with these permissions) can; a receptionist without them cannot, and still adds counselling.
        assertEquals(setOf("counselling", "personal"), gates(ActingRole.manager, ownTrainee, null, couples = false, sell = true).canAdd)
        val receptionist = gates(ActingRole.receptionist, ownTrainee, null)
        assertEquals(setOf("counselling"), receptionist.canAdd)
        assertFalse(receptionist.canLink)
        // Selling and linking are separate permissions.
        assertTrue(gates(ActingRole.consultant, ownTrainee, null, couples = true, sell = false).canLink)
        assertFalse("personal" in gates(ActingRole.consultant, ownTrainee, null, couples = true, sell = false).canAdd)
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
        assertFalse(gates(ActingRole.manager, expired, null, couples = true, sell = true).canLink)
        assertTrue(gates(ActingRole.manager, MemberPageFixtures.member(), null, couples = true, sell = true).canLink)
        val linked = MemberPageFixtures.member(active = true, bookable = false, partner = "m2" to "Lior")
        assertTrue(gates(ActingRole.manager, linked, null, couples = true, sell = true).canUnlink)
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
}
