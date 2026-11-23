package dev.omni.pilot.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextInputSelection
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.text.TextRange
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.editableText
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.shadows.ShadowDialog

/** The birth date field on screen: the text field holds the digits, the slashes are drawn, and the cursor stays put. */
@RunWith(RobolectricTestRunner::class)
class BirthDateFieldComposeTest {
    @get:Rule val rule = createComposeRule()

    private var shaped by mutableStateOf("")

    private fun show(enabled: Boolean = true): SemanticsNodeInteraction {
        rule.setOmni { BirthDateField(shaped, { shaped = it }, "תאריך לידה", Modifier.testTag("bd"), enabled = enabled) }
        return rule.onNodeWithTag("bd")
    }

    private fun SemanticsNodeInteraction.selection(): TextRange = fetchSemanticsNode().config[SemanticsProperties.TextSelectionRange]

    @Test fun `Backspace after the 7 of 17051990 deletes it and the cursor stays after the 1, also after the field settles`() {
        val field = show()
        field.performTextInput("17051990")
        rule.waitForIdle()
        assertEquals("17/05/1990", field.editableText())
        field.performTextInputSelection(TextRange(2), relativeToOriginalText = true)
        field.performKeyInput { pressKey(Key.Backspace) }
        rule.waitForIdle()
        assertEquals("10/51/990", field.editableText())
        assertEquals("10/51/990", shaped)
        assertEquals(TextRange(1), field.selection())
        // The field's 300 ms settle must not move the cursor to the end.
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertEquals("10/51/990", field.editableText())
        assertEquals(TextRange(1), field.selection())
    }

    @Test fun `Backspace right after a slash deletes the digit before it`() {
        val field = show()
        field.performTextInput("17051990")
        rule.waitForIdle()
        // Drawn position 3 is just after the first slash.
        field.performTextInputSelection(TextRange(3), relativeToOriginalText = false)
        field.performKeyInput { pressKey(Key.Backspace) }
        rule.waitForIdle()
        assertEquals("10/51/990", field.editableText())
        assertEquals(TextRange(1), field.selection())
    }

    @Test fun `a pasted ISO date is taken as that date`() {
        val field = show()
        field.performTextInput("1990-04-12")
        rule.waitForIdle()
        assertEquals("12/04/1990", shaped)
        assertEquals("12/04/1990", field.editableText())
    }

    private fun open() = rule.onNodeWithTag("birth-date-pick").performClick().also { rule.waitForIdle() }

    private fun pickerOpen() = rule.onAllNodesWithTag("birth-picker").fetchSemanticsNodes().isNotEmpty()

    @Test fun `the field shows the calendar button with its label`() {
        show()
        rule.onNodeWithContentDescription(hebrew(K.COMMON_CHOOSE_DATE)).assertExists()
        rule.onNodeWithTag("birth-date-pick").assertExists()
    }

    @Test fun `pressing the button opens the window titled with the field's name`() {
        show()
        open()
        assertTrue(pickerOpen())
        rule.onNode(hasText(hebrew(K.DETAILS_BIRTH_DATE)) and hasAnyAncestor(hasTestTag("birth-picker"))).assertExists()
    }

    @Test fun `scrolling the wheels to 17 May 1990 and choosing gives the field what typing the digits gives`() {
        show()
        open()
        rule.onNodeWithTag("birth-wheel-year").performScrollToIndex(1990 - BIRTH_MIN_YEAR)
        rule.onNodeWithTag("birth-wheel-month").performScrollToIndex(4)
        rule.onNodeWithTag("birth-wheel-day").performScrollToIndex(16)
        rule.waitForIdle()
        rule.onNodeWithTag("birth-picker-choose").performClick()
        rule.waitForIdle()
        assertEquals("17/05/1990", shaped)
        assertFalse(pickerOpen())
        assertEquals("17/05/1990", rule.onNodeWithTag("bd").editableText())
    }

    @Test fun `a field holding a date that does not exist opens on 1 January 2000`() {
        shaped = "31/02/1990"
        show()
        open()
        rule.onNodeWithTag("birth-picker-choose").performClick()
        rule.waitForIdle()
        assertEquals("01/01/2000", shaped)
    }

    @Test fun `a half typed date opens on 1 January 2000`() {
        shaped = "12/0"
        show()
        open()
        rule.onNodeWithTag("birth-picker-choose").performClick()
        rule.waitForIdle()
        assertEquals("01/01/2000", shaped)
    }

    @Test fun `a typed date is where the picker opens`() {
        shaped = "17/05/1990"
        show()
        open()
        rule.onNodeWithTag("birth-picker-choose").performClick()
        rule.waitForIdle()
        assertEquals("17/05/1990", shaped)
    }

    @Test fun `Cancel closes the window and leaves the field as it was`() {
        shaped = "17/05/1990"
        show()
        open()
        rule.onNodeWithTag("birth-wheel-year").performScrollToIndex(10)
        rule.waitForIdle()
        rule.onNodeWithTag("birth-picker-cancel").performClick()
        rule.waitForIdle()
        assertFalse(pickerOpen())
        assertEquals("17/05/1990", shaped)
    }

    @Test fun `system Back closes the window and leaves the field as it was`() {
        shaped = "17/05/1990"
        show()
        open()
        @Suppress("DEPRECATION")
        rule.runOnUiThread { ShadowDialog.getLatestDialog().onBackPressed() }
        rule.waitForIdle()
        assertFalse(pickerOpen())
        assertEquals("17/05/1990", shaped)
    }

    @Test fun `a disabled field's button does nothing`() {
        show(enabled = false)
        rule.onNodeWithTag("birth-date-pick").assertIsNotEnabled()
        rule.onNodeWithTag("birth-date-pick").performClick()
        rule.waitForIdle()
        assertFalse(pickerOpen())
    }

    @Test fun `typing still works with the button there`() {
        val field = show()
        field.performTextInput("17051990")
        rule.waitForIdle()
        assertEquals("17/05/1990", shaped)
        rule.onNodeWithTag("birth-date-pick").assertExists()
    }
}
