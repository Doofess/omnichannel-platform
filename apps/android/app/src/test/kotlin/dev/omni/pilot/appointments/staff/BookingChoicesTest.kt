package dev.omni.pilot.appointments.staff

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.staff.StaffFixtures.consultant
import dev.omni.pilot.appointments.staff.StaffFixtures.profile
import dev.omni.pilot.appointments.staff.StaffFixtures.provider
import dev.omni.pilot.appointments.staff.StaffFixtures.trainer
import dev.omni.pilot.appointments.staff.StaffFixtures.type
import dev.omni.pilot.staff.staffPowers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BookingChoicesTest {
    private val manager = staffPowers(setOf("appointments.manage_workouts", "appointments.manage_consultant_meetings"), ActingRole.manager)
    private val reception = staffPowers(setOf("appointments.manage_consultant_meetings", "tours.manage_own"), ActingRole.receptionist)
    private val types = listOf(
        type("m2", "consultant_meeting", nameHe = "ב"), type("m1", "consultant_meeting", nameHe = "א"),
        type("c1", "couples_session"), type("t2", "trainer_session", nameHe = "ב"), type("t1", "trainer_session", nameHe = "א"),
    )

    @Test fun `a manager gets sessions couples then meetings`() {
        assertEquals(listOf("t1", "t2", "c1", "m1", "m2"), bookableTypes(types, ActingRole.manager, manager).map { it.id })
    }

    @Test fun `a meetings only role gets meetings`() {
        assertEquals(listOf("m1", "m2"), bookableTypes(types, ActingRole.receptionist, reception).map { it.id })
    }

    @Test fun `a trainer gets no meetings`() {
        val p = staffPowers(emptySet(), ActingRole.trainer)
        assertEquals(listOf("t1", "t2", "c1"), bookableTypes(types, ActingRole.trainer, p).map { it.id })
        assertEquals(listOf("t1", "t2", "c1", "m1", "m2"), bookableTypes(types, ActingRole.consultant, staffPowers(emptySet(), ActingRole.consultant)).map { it.id })
    }

    @Test fun `disabled types are left out`() {
        val some = types + type("t3", "trainer_session", enabled = false)
        assertFalse(bookableTypes(some, ActingRole.manager, manager).any { it.id == "t3" })
    }

    @Test fun `a person with both profiles is under both kinds`() {
        val both = provider("p", profile("trainer"), profile("consultant"))
        val choices = listOf(both, trainer("t"), consultant("c"))
        val session = types.first { it.id == "t1" }
        val meeting = types.first { it.id == "m1" }
        assertEquals(listOf("p", "t"), providersForType(session, choices, "b1").map { it.id })
        assertEquals(listOf("p", "c"), providersForType(meeting, choices, "b1").map { it.id })
    }

    @Test fun `a consultant books meetings on any consultant and sessions on any trainer (D454)`() {
        val all = listOf(
            consultant("me"), trainer("t"), consultant("c2"),
            provider("off", profile("consultant", enabled = false)), provider("far", profile("consultant", branch = "b2")),
        )
        val choices = bookingChoices(ActingRole.consultant, staffPowers(emptySet(), ActingRole.consultant), all, "me", "b1")
        val meeting = types.first { it.id == "m1" }
        val session = types.first { it.id == "t1" }
        assertEquals(listOf("me", "c2"), providersForType(meeting, choices, "b1").map { it.id })
        assertEquals(listOf("t"), providersForType(session, choices, "b1").map { it.id })
    }

    @Test fun `the booking form's staff of every other role are the calendar's`() {
        val all = listOf(consultant("c1"), trainer("t1"), consultant("c2"), trainer("t2"))
        val trainerPowers = staffPowers(emptySet(), ActingRole.trainer)
        assertEquals(listOf("t2"), bookingChoices(ActingRole.trainer, trainerPowers, all, "t2", "b1").map { it.id })
        assertEquals(listOf("c1", "t1", "c2", "t2"), bookingChoices(ActingRole.manager, manager, all, null, "b1").map { it.id })
        assertEquals(listOf("c1", "t1", "c2", "t2"), bookingChoices(ActingRole.receptionist, reception, all, null, "b1").map { it.id })
        assertTrue(bookingChoices(ActingRole.member, staffPowers(emptySet(), ActingRole.member), all, null, "b1").isEmpty())
        // Whatever the calendar's rule gives a role, with and without its permissions, the form gives the same.
        for (role in ActingRole.entries.filter { it != ActingRole.consultant }) {
            for (powers in listOf(manager, reception, staffPowers(emptySet(), role))) {
                assertEquals(role.wire, providerChoices(role, powers, all, "t2", "b1"), bookingChoices(role, powers, all, "t2", "b1"))
            }
        }
    }

    @Test fun `no type gives no staff`() {
        assertTrue(providersForType(null, listOf(trainer("t")), "b1").isEmpty())
    }

    @Test fun `tour is offered only with a tour booking power`() {
        assertTrue(offersTour(reception))
        assertTrue(offersTour(staffPowers(setOf("tours.manage"), ActingRole.manager)))
        assertFalse(offersTour(staffPowers(setOf("tours.read"), ActingRole.manager)))
        assertFalse(offersTour(manager))
    }
}
