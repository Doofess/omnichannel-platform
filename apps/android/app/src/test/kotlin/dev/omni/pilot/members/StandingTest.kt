package dev.omni.pilot.members

import dev.omni.pilot.api.model.StandingOccurrence
import dev.omni.pilot.api.model.StandingOccurrenceOutcome
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.testing.longDateWords
import java.util.TimeZone
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StandingTest {
    private val he = StringContext(Lang.he, Form.slash)
    private val en = StringContext(Lang.en, Form.slash)

    @Test fun `the grid runs 06-00 to 22-30 every 30 minutes`() {
        assertEquals(34, Standing.GRID.size)
        assertEquals("06:00", Standing.GRID.first())
        assertEquals("22:30", Standing.GRID.last())
        val minutes = Standing.GRID.map { it.substring(0, 2).toInt() * 60 + it.substring(3).toInt() }
        assertEquals(List(33) { 30 }, minutes.zipWithNext { a, b -> b - a })
    }

    @Test fun `minutes are clamped to 15 to 240 in steps of 15`() {
        assertEquals(15, Standing.MIN_MINUTES)
        assertEquals(240, Standing.MAX_MINUTES)
        assertEquals(15, Standing.STEP_MINUTES)
        assertEquals(15, Standing.clampMinutes(0))
        assertEquals(15, Standing.clampMinutes(22))
        assertEquals(30, Standing.clampMinutes(23))
        assertEquals(60, Standing.clampMinutes(60))
        assertEquals(75, Standing.clampMinutes(68))
        assertEquals(240, Standing.clampMinutes(500))
    }

    @Test fun `weekday 0 is Sunday and the time is kept as sent`() {
        val zone = TimeZone.getDefault()
        try {
            TimeZone.setDefault(TimeZone.getTimeZone("Pacific/Kiritimati"))
            assertEquals("יום א׳ 19:00 · 60 דקות", Standing.formatSlot(0, "19:00", 60, he))
            assertEquals("Sat 06:30 · 15 min", Standing.formatSlot(6, "06:30", 15, en))
        } finally {
            TimeZone.setDefault(zone)
        }
    }

    @Test fun `a skipped line names the date with its year, in both languages`() {
        val o = StandingOccurrence("2027-10-30", "19:00", StandingOccurrenceOutcome.SKIPPED, "MEMBER_OVERLAP", null, null)
        assertTrue(Standing.skippedLine(o, null, he).contains(longDateWords(Lang.he, 2027, 10, 30)))
        assertTrue(Standing.skippedLine(o, null, en).contains(longDateWords(Lang.en, 2027, 10, 30)))
    }

    @Test fun `own skip keys are MEMBER_OVERLAP and TYPE_DISABLED`() {
        assertEquals(K.STANDING_SKIP_MEMBER_OVERLAP, Standing.ownSkipKey("MEMBER_OVERLAP"))
        assertEquals(K.STANDING_SKIP_TYPE_DISABLED, Standing.ownSkipKey("TYPE_DISABLED"))
        assertNull(Standing.ownSkipKey("PROVIDER_OVERLAP"))
        assertNull(Standing.ownSkipKey(null))
    }
}
