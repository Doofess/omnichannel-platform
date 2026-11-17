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
        assertEquals(listOf("p", "t"), providersForType(session, ActingRole.manager, choices, null, "b1").map { it.id })
        assertEquals(listOf("p", "c"), providersForType(meeting, ActingRole.manager, choices, null, "b1").map { it.id })
    }

    @Test fun `a consultant books meetings only on themselves`() {
        val choices = listOf(consultant("me"), trainer("t"))
        val meeting = types.first { it.id == "m1" }
        val session = types.first { it.id == "t1" }
        assertEquals(listOf("me"), providersForType(meeting, ActingRole.consultant, choices, "me", "b1").map { it.id })
        assertEquals(listOf("t"), providersForType(session, ActingRole.consultant, choices, "me", "b1").map { it.id })
    }

    @Test fun `no type gives no staff`() {
        assertTrue(providersForType(null, ActingRole.manager, listOf(trainer("t")), null, "b1").isEmpty())
    }

    @Test fun `tour is offered only with a tour booking power`() {
        assertTrue(offersTour(reception))
        assertTrue(offersTour(staffPowers(setOf("tours.manage"), ActingRole.manager)))
        assertFalse(offersTour(staffPowers(setOf("tours.read"), ActingRole.manager)))
        assertFalse(offersTour(manager))
    }
}
