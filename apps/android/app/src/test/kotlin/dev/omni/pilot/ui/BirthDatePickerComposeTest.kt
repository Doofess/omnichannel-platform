package dev.omni.pilot.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import org.junit.Assert.assertTrue
import dev.omni.pilot.testing.setOmni
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The window with its own range rules: a day or month out of range moves to the last one offered. */
@RunWith(RobolectricTestRunner::class)
class BirthDatePickerComposeTest {
    @get:Rule val rule = createComposeRule()
    private val today = LocalDate.of(2026, 11, 23)
    private var chosen: LocalDate? = null

    private fun show(start: LocalDate) {
        rule.setOmni { BirthDatePickerDialog(start, today, onChoose = { chosen = it }, onDismiss = {}) }
        rule.waitForIdle()
    }

    private fun choose(): LocalDate? {
        rule.onNodeWithTag("birth-picker-choose").performClick()
        rule.waitForIdle()
        return chosen
    }

    @Test fun `it opens on the start date`() {
        show(LocalDate.of(1990, 5, 17))
        assertEquals(LocalDate.of(1990, 5, 17), choose())
    }

    @Test fun `Choose with idle wheels answers once with the shown date`() {
        val answers = mutableListOf<LocalDate>()
        rule.setOmni { BirthDatePickerDialog(LocalDate.of(1990, 5, 17), today, onChoose = { answers += it }, onDismiss = {}) }
        rule.waitForIdle()
        rule.onNodeWithTag("birth-picker-choose").performClick()
        rule.waitForIdle()
        assertEquals(listOf(LocalDate.of(1990, 5, 17)), answers)
    }

    @Test fun `Choose while the year wheel is still flinging waits and answers with the year it settles on`() {
        val answers = mutableListOf<LocalDate>()
        rule.mainClock.autoAdvance = false
        rule.setOmni { BirthDatePickerDialog(LocalDate.of(2000, 6, 15), today, onChoose = { answers += it }, onDismiss = {}) }
        rule.mainClock.advanceTimeBy(500)
        rule.onNodeWithTag("birth-wheel-year").performTouchInput { swipeUp(startY = bottom * 0.8f, endY = top * 1.2f, durationMillis = 80) }
        rule.mainClock.advanceTimeBy(100)
        rule.onNodeWithTag("birth-picker-choose").performClick()
        rule.mainClock.advanceTimeBy(50)
        assertTrue("Choose answered before the wheel settled: $answers", answers.none { it.year == 2000 })
        assertTrue(answers.isEmpty())
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals(1, answers.size)
        assertTrue("the year is still 2000", answers[0].year != 2000)
    }

    @Test fun `a wheel still reports after its correction was interrupted by a touch`() {
        val answers = mutableListOf<LocalDate>()
        rule.mainClock.autoAdvance = false
        rule.setOmni { BirthDatePickerDialog(LocalDate.of(2000, 6, 15), today, onChoose = { answers += it }, onDismiss = {}) }
        rule.mainClock.advanceTimeBy(500)
        val year = rule.onNodeWithTag("birth-wheel-year")
        // Off-centre without a fling, so nothing snaps it: the wheel stops about a third of a row from the middle.
        val third = with(rule.density) { 15.dp.toPx() }
        year.performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, third) }
        // Long enough for the wheel to report the stop and start its correction, not long enough to finish it.
        rule.mainClock.advanceTimeBy(32)
        year.performTouchInput { down(center); moveBy(Offset(0f, -40f)); up() }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        // The wheel must still report: a normal swipe, then Choose answers with the year the wheel shows.
        year.performTouchInput { swipeUp(startY = bottom * 0.8f, endY = top * 1.2f, durationMillis = 80) }
        rule.waitForIdle()
        val shown = year.fetchSemanticsNode().config[SemanticsProperties.StateDescription].filter { it.isDigit() }.toInt()
        rule.onNodeWithTag("birth-picker-choose").performClick()
        rule.waitForIdle()
        assertEquals(1, answers.size)
        assertEquals("the answer follows the wheel", shown, answers[0].year)
    }

    @Test fun `29 February 2024 with the year moved to 2023 becomes 28 February`() {
        show(LocalDate.of(2024, 2, 29))
        rule.onNodeWithTag("birth-wheel-year").performScrollToIndex(2023 - BIRTH_MIN_YEAR)
        rule.waitForIdle()
        assertEquals(LocalDate.of(2023, 2, 28), choose())
    }

    @Test fun `in the current year the months and days after today are not offered`() {
        show(LocalDate.of(2025, 12, 31))
        rule.onNodeWithTag("birth-wheel-year").performScrollToIndex(2026 - BIRTH_MIN_YEAR)
        rule.waitForIdle()
        assertEquals(today, choose())
    }
}
