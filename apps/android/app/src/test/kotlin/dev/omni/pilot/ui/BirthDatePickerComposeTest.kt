package dev.omni.pilot.ui

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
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
