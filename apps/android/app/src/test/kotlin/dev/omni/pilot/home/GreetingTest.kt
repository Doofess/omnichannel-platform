package dev.omni.pilot.home

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.meJson
import dev.omni.pilot.ui.AppIcons
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class GreetingTest {
    private fun at(date: String, h: Int, m: Int = 0): Instant =
        LocalDateTime.of(LocalDate.parse(date), java.time.LocalTime.of(h, m)).atZone(JerusalemTime.ZONE).toInstant()

    private val days = listOf("2026-01-15", "2026-07-15")

    private data class Case(val h: Int, val m: Int, val key: String)

    @Test fun `the greeting follows the hour in Jerusalem, in winter and in summer`() {
        val cases = listOf(
            Case(4, 59, K.GREETING_NIGHT), Case(5, 0, K.GREETING_MORNING), Case(11, 59, K.GREETING_MORNING),
            Case(12, 0, K.GREETING_AFTERNOON), Case(16, 59, K.GREETING_AFTERNOON), Case(17, 0, K.GREETING_EVENING),
            Case(21, 59, K.GREETING_EVENING), Case(22, 0, K.GREETING_NIGHT), Case(0, 0, K.GREETING_NIGHT),
        )
        for (day in days) for (c in cases) assertEquals("$day ${c.h}:${c.m}", c.key, greetingKey(at(day, c.h, c.m)))
    }

    @Test fun `each part of the day has its icon, sunrise, sun, moon behind a cloud and moon`() {
        assertEquals(AppIcons.SunHorizon, dayPart(at("2026-01-15", 5)).icon)
        assertEquals(AppIcons.Sun, dayPart(at("2026-01-15", 12)).icon)
        assertEquals(AppIcons.CloudMoon, dayPart(at("2026-01-15", 17)).icon)
        assertEquals(AppIcons.MoonStars, dayPart(at("2026-01-15", 22)).icon)
        assertEquals(AppIcons.MoonStars, dayPart(at("2026-01-15", 4, 59)).icon)
        assertEquals(DayPart.entries.map { it.key }, listOf(K.GREETING_MORNING, K.GREETING_AFTERNOON, K.GREETING_EVENING, K.GREETING_NIGHT))
    }

    @Test fun `the next change is the next boundary strictly after now`() {
        for (day in days) {
            assertEquals(at(day, 12), nextGreetingChange(at(day, 11, 59)))
            assertEquals(at(day, 17), nextGreetingChange(at(day, 12)))
            assertEquals(at(day, 5), nextGreetingChange(at(day, 3)))
        }
        assertEquals(at("2026-01-16", 5), nextGreetingChange(at("2026-01-15", 23, 30)))
    }

    @Test fun `the next change across a clock change is still a wall time`() {
        // Israel moves to summer time on 2026-03-27 at 02:00.
        assertEquals(at("2026-03-27", 5), nextGreetingChange(at("2026-03-26", 23)))
    }

    private fun me(staff: List<String>, staffName: String?, memberName: String?): Me =
        OmniJson.json.decodeFromString(Me.serializer(), meJson(staff = staff, staffName = staffName, memberName = memberName))

    @Test fun `a staff role prefers the staff name, then the member name`() {
        assertEquals("S", displayNameFor(me(listOf("trainer"), "S", "M"), "b1", ActingRole.trainer))
        assertEquals("M", displayNameFor(me(listOf("trainer"), null, "M"), "b1", ActingRole.trainer))
    }

    @Test fun `the member role prefers the member name, then the staff name`() {
        assertEquals("M", displayNameFor(me(listOf("trainer"), "S", "M"), "b1", ActingRole.member))
        assertEquals("S", displayNameFor(me(listOf("trainer"), "S", null), "b1", ActingRole.member))
        assertEquals("M", displayNameFor(me(listOf("trainer"), "S", "M"), "b1", null))
    }

    private fun meFirst(staff: List<String>, staffFirst: String?, memberFirst: String?, staffName: String? = "Full Staff", memberName: String? = "Full Member"): Me =
        OmniJson.json.decodeFromString(Me.serializer(), meJson(staff = staff, staffName = staffName, memberName = memberName, staffFirst = staffFirst, memberFirst = memberFirst))

    @Test fun `the greeting name is the saved first name for the acting role`() {
        assertEquals("Noa", greetingNameFor(meFirst(listOf("trainer"), "Noa", "Dana"), "b1", ActingRole.trainer))
        assertEquals("Dana", greetingNameFor(meFirst(listOf("trainer"), null, "Dana"), "b1", ActingRole.trainer))
        assertEquals("Dana", greetingNameFor(meFirst(listOf("trainer"), "Noa", "Dana"), "b1", ActingRole.member))
        assertEquals("Noa", greetingNameFor(meFirst(listOf("trainer"), "Noa", null), "b1", ActingRole.member))
        assertEquals("Dana", greetingNameFor(meFirst(listOf("trainer"), "Noa", "Dana"), "b1", null))
        assertEquals("a first name with a space is kept whole", "אנה מריה", greetingNameFor(meFirst(listOf("trainer"), null, "אנה מריה"), "b1", ActingRole.member))
    }

    @Test fun `without a first name the greeting stands alone`() {
        // The full names are there, and are not cut or used instead.
        assertNull(greetingNameFor(meFirst(listOf("trainer"), null, null), "b1", ActingRole.trainer))
        assertNull(greetingNameFor(meFirst(listOf("trainer"), " ", ""), "b1", ActingRole.trainer))
        assertNull(greetingNameFor(meFirst(listOf("trainer"), "Noa", "Dana"), "other", ActingRole.trainer))
    }

    @Test fun `blank names and an unknown branch give null`() {
        assertNull(displayNameFor(me(listOf("trainer"), " ", ""), "b1", ActingRole.trainer))
        assertNull(displayNameFor(me(listOf("trainer"), "S", "M"), "other", ActingRole.trainer))
    }
}
