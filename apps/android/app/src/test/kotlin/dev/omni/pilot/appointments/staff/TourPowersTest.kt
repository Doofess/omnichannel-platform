package dev.omni.pilot.appointments.staff

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.staff.staffPowers
import org.junit.Assert.assertEquals
import org.junit.Test

class TourPowersTest {
    private fun powers(vararg p: String, role: ActingRole = ActingRole.receptionist) = staffPowers(p.toSet(), role)

    @Test fun `tour powers come from permissions, never from the role name`() {
        val own = powers("tours.read", "tours.manage_own")
        assertEquals(Triple(true, true, false), Triple(own.seesTours, own.booksOwnTours, own.booksAnyTour))
        // A role named manager without the grants has none; a trainer with the grants has them.
        val bare = powers(role = ActingRole.manager)
        assertEquals(Triple(false, false, false), Triple(bare.seesTours, bare.booksOwnTours, bare.booksAnyTour))
        val any = powers("tours.read", "tours.manage", role = ActingRole.trainer)
        assertEquals(Triple(true, false, true), Triple(any.seesTours, any.booksOwnTours, any.booksAnyTour))
        val readOnly = powers("tours.read", role = ActingRole.fitness_manager)
        assertEquals(Triple(true, false, false), Triple(readOnly.seesTours, readOnly.booksOwnTours, readOnly.booksAnyTour))
    }
}
