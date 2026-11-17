package dev.omni.pilot.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.platform.testTag
import dev.omni.pilot.testing.setOmni
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class TodayCalendarIconTest {
    @get:Rule val rule = createComposeRule()

    private fun day(): Int = rule.onNodeWithTag("today").fetchSemanticsNode().config[TodayIconDay]

    @Test fun `the day is the day of the month in Israel, not in UTC`() {
        assertEquals(18, dayOfMonthInIsrael(Instant.parse("2026-11-17T23:30:00Z")))
        assertEquals(5, dayOfMonthInIsrael(Instant.parse("2026-11-05T10:00:00Z")))
    }

    @Test fun `the number sits on the page under the header band, the same numbers as on Windows`() {
        assertEquals(128, TODAY_ICON_CENTRE_X)
        assertEquals(152, TODAY_ICON_CENTRE_Y)
        assertEquals(96, TODAY_ICON_FONT)
    }

    @Test fun `the icon carries the day and the name of its shape`() {
        rule.setOmni {
            CompositionLocalProvider(LocalNow provides { Instant.parse("2026-11-17T23:30:00Z") }) {
                TodayCalendarIcon(rememberTodayDay(), Modifier.testTag("today"))
            }
        }
        assertEquals(18, day())
        assertEquals("CalendarBlank", rule.onNodeWithTag("today").fetchSemanticsNode().config[dev.omni.pilot.ui.glass.TitleIconName])
    }

    @Test fun `a changed clock is read at once`() {
        var clock by mutableStateOf<() -> Instant>({ Instant.parse("2026-11-17T10:00:00Z") })
        rule.setOmni {
            CompositionLocalProvider(LocalNow provides clock) { TodayCalendarIcon(rememberTodayDay(), Modifier.testTag("today")) }
        }
        assertEquals(17, day())
        clock = { Instant.parse("2026-11-05T10:00:00Z") }
        rule.waitForIdle()
        assertEquals(5, day())
    }

    @Test fun `an icon left open across midnight changes its day by itself`() {
        val zone = ZoneId.of("Asia/Jerusalem")
        var t = LocalDate.of(2026, 11, 17).atTime(23, 59, 30).atZone(zone).toInstant()
        rule.setOmni {
            CompositionLocalProvider(LocalNow provides { t }) { TodayCalendarIcon(rememberTodayDay(), Modifier.testTag("today")) }
        }
        rule.waitForIdle()
        assertEquals(17, day())
        rule.mainClock.autoAdvance = false
        t = LocalDate.of(2026, 11, 18).atTime(0, 0, 1).atZone(zone).toInstant()
        rule.mainClock.advanceTimeBy(31_000)
        rule.waitForIdle()
        assertEquals(18, day())
    }
}
