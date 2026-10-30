package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class MemberGatesTest {
    private val none = MemberGates(
        canReassign = false, canSeeConsultant = false, canChangeConsultant = false, canLink = false, canUnlink = false,
        canWithdraw = false, canDesk = false, canBook = false, canStand = false, canAdd = emptySet(), canExtend = false,
    )

    private val ownTrainee = MemberPageFixtures.member(trainer = "s1")
    private val otherTrainee = MemberPageFixtures.member(trainer = "s2")

    @Test fun `gates for every role`() {
        assertEquals("a member reaches nothing", none, memberGates(ActingRole.member, ownTrainee, null))
        assertEquals(
            "a trainer on their own trainee",
            none.copy(canBook = true, canStand = true),
            memberGates(ActingRole.trainer, ownTrainee, "s1"),
        )
        assertEquals(
            "a trainer on another trainer's trainee",
            none,
            memberGates(ActingRole.trainer, otherTrainee, "s1"),
        )
        assertEquals(
            "a trainer with no card",
            none,
            memberGates(ActingRole.trainer, ownTrainee, null),
        )
        assertEquals(
            "a consultant",
            none.copy(
                canReassign = true, canSeeConsultant = true, canChangeConsultant = true, canLink = true, canUnlink = true,
                canWithdraw = true, canBook = true, canAdd = setOf("counselling", "personal"),
            ),
            memberGates(ActingRole.consultant, ownTrainee, "c1"),
        )
        assertEquals(
            "a receptionist",
            none.copy(canSeeConsultant = true, canChangeConsultant = true, canDesk = true, canBook = true, canAdd = setOf("counselling")),
            memberGates(ActingRole.receptionist, ownTrainee, null),
        )
        assertEquals(
            "a manager",
            MemberGates(
                canReassign = true, canSeeConsultant = true, canChangeConsultant = true, canLink = true, canUnlink = true,
                canWithdraw = true, canDesk = true, canBook = true, canStand = true, canAdd = setOf("counselling", "personal"),
                canExtend = true,
            ),
            memberGates(ActingRole.manager, ownTrainee, null),
        )
    }

    @Test fun `standing times need an assigned trainer`() {
        assertFalse(memberGates(ActingRole.manager, MemberPageFixtures.member(trainer = null), null).canStand)
    }

    @Test fun `an inactive member cannot be booked by anyone`() {
        val inactive = MemberPageFixtures.member(active = false)
        for (role in ActingRole.entries) {
            assertFalse("$role", memberGates(role, inactive, "s1").canBook)
        }
    }
}
