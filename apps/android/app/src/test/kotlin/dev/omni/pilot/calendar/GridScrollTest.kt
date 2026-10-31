package dev.omni.pilot.calendar

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class GridScrollTest {
    private val hour = 64f

    @Test fun `with only the clock it opens one hour above now`() {
        assertEquals(10 * hour - hour, gridScrollTarget(10 * hour, null, hour)!!, 0.01f)
    }

    @Test fun `a session that started before now minus one hour wins`() {
        // now 11:00 (5 h below the 06:00 top), first appointment 08:00 (2 h): half an hour above it
        assertEquals(2 * hour - hour / 2, gridScrollTarget(5 * hour, 2 * hour, hour)!!, 0.01f)
    }

    @Test fun `now minus one hour wins when the first appointment is later`() {
        assertEquals(5 * hour - hour, gridScrollTarget(5 * hour, 9 * hour, hour)!!, 0.01f)
    }

    @Test fun `with no clock it opens half an hour above the first appointment, as Expo does`() {
        assertEquals(3 * hour - hour / 2, gridScrollTarget(null, 3 * hour, hour)!!, 0.01f)
    }

    @Test fun `it never scrolls above the top`() {
        assertEquals(0f, gridScrollTarget(hour / 2, null, hour)!!, 0f)
        assertEquals(0f, gridScrollTarget(null, 0f, hour)!!, 0f)
    }

    @Test fun `nothing to scroll to gives null`() {
        assertNull(gridScrollTarget(null, null, hour))
    }
}
