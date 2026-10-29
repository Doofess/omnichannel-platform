package dev.omni.pilot.calendar

import androidx.compose.ui.test.assertContentDescriptionContains
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h900dp")
class MonthGridTest {
    @get:Rule val rule = createComposeRule()

    private val selected = LocalDate.of(2026, 10, 14)

    @Test fun `October 2026 shows five weeks starting Sunday 27 September`() {
        rule.setOmni { MonthGrid(2026, 10, emptyMap(), selected, onDay = {}) }
        for (w in 0..4) rule.onNodeWithTag("month-week-$w").assertExists()
        rule.onNodeWithTag("month-week-5").assertDoesNotExist()
        rule.onNodeWithTag("month-day-2026-09-27").assertExists()
        rule.onNodeWithTag("month-day-2026-10-31").assertExists()
        rule.onNodeWithTag("month-day-2026-11-01").assertDoesNotExist()
    }

    @Test fun `tapping a day calls onDay with that date`() {
        var tapped: LocalDate? = null
        rule.setOmni { MonthGrid(2026, 10, emptyMap(), selected, onDay = { tapped = it }) }
        rule.onNodeWithTag("month-day-2026-10-21").performClick()
        assertEquals(LocalDate.of(2026, 10, 21), tapped)
    }

    @Test fun `a day of the neighbouring month cannot be tapped`() {
        var tapped: LocalDate? = null
        rule.setOmni { MonthGrid(2026, 10, emptyMap(), selected, onDay = { tapped = it }) }
        rule.onNodeWithTag("month-day-2026-09-28").assertIsNotEnabled()
        assertNull(tapped)
    }

    @Test fun `a day with appointments has a dot and a count description`() {
        val counts = mapOf(LocalDate.of(2026, 10, 14) to 2, LocalDate.of(2026, 10, 15) to 1)
        rule.setOmni { MonthGrid(2026, 10, counts, selected, onDay = {}) }
        rule.onNodeWithTag("month-dot-2026-10-14", useUnmergedTree = true).assertExists()
        rule.onNodeWithTag("month-day-2026-10-14").assertContentDescriptionContains(hebrew(K.CALENDAR_COUNT, "n" to 2), substring = true)
        rule.onNodeWithTag("month-day-2026-10-15").assertContentDescriptionContains(hebrew(K.CALENDAR_COUNT_ONE), substring = true)
        rule.onNodeWithTag("month-dot-2026-10-16", useUnmergedTree = true).assertDoesNotExist()
    }
}
