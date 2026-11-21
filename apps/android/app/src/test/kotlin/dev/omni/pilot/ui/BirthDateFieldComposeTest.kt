package dev.omni.pilot.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextInputSelection
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.text.TextRange
import dev.omni.pilot.testing.editableText
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The birth date field on screen: the text field holds the digits, the slashes are drawn, and the cursor stays put. */
@RunWith(RobolectricTestRunner::class)
class BirthDateFieldComposeTest {
    @get:Rule val rule = createComposeRule()

    private var shaped by mutableStateOf("")

    private fun show(): SemanticsNodeInteraction {
        rule.setOmni { BirthDateField(shaped, { shaped = it }, "תאריך לידה", Modifier.testTag("bd")) }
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
}
