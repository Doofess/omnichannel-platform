package dev.omni.pilot.branch

import dev.omni.pilot.calendar.JerusalemTime
import java.time.Instant
import java.time.LocalDate
import java.util.TimeZone
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HoursWeekTest {
    @Test fun `first seven days, closed and special from no windows, saturday windows joined, today only on the matching date`() {
        val rows = hoursWeek(BranchFixtures.days(), LocalDate.of(2026, 11, 2))
        assertEquals(7, rows.size)
        assertEquals(listOf(0, 1, 2, 3, 4, 5, 6), rows.map { it.weekday })
        val wed = rows[3]
        assertTrue(wed.closed)
        assertTrue(wed.special)
        assertEquals("", wed.windows)
        assertEquals("08:00–13:00, 17:00–22:00", rows[6].windows)
        assertEquals("06:00–23:00", rows[0].windows)
        assertFalse(rows[0].special)
        assertEquals(listOf(1), rows.indices.filter { rows[it].today })
    }

    @Test fun `no date matches means no row is today`() {
        assertTrue(hoursWeek(BranchFixtures.days(), LocalDate.of(2026, 12, 25)).none { it.today })
    }

    @Test fun `a device in New York just after midnight in Israel still has Thursday as today`() {
        val before = TimeZone.getDefault()
        try {
            TimeZone.setDefault(TimeZone.getTimeZone("America/New_York"))
            val today = JerusalemTime.today(Instant.parse("2026-11-04T23:30:00Z"))
            assertEquals(LocalDate.of(2026, 11, 5), today)
            val rows = hoursWeek(BranchFixtures.days(), today)
            assertEquals(4, rows.single { it.today }.weekday)
        } finally {
            TimeZone.setDefault(before)
        }
    }
}
