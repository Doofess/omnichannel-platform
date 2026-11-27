package dev.omni.pilot.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.LayoutDirection
import dev.omni.pilot.testing.editableText
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.testing.sharedVectors
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The phone field on screen: the text field holds the digits, the dashes are drawn, and every cursor offset stays inside the text. */
@RunWith(RobolectricTestRunner::class)
class PhoneFieldTest {
    @get:Rule val rule = createComposeRule()

    private var held by mutableStateOf("")
    private val sent = mutableListOf<String>()

    private fun show(seed: String = ""): SemanticsNodeInteraction {
        held = seed
        rule.setOmni { OmniPhoneField(held, { sent += it; held = it }, "טלפון", Modifier.testTag("ph")) }
        return rule.onNodeWithTag("ph")
    }

    @Test fun `typing 0501234567 shows the dashes and sends the digits only`() {
        val field = show()
        field.performTextInput("0501234567")
        rule.waitForIdle()
        assertEquals("050-123-4567", field.editableText())
        assertEquals("0501234567", held)
    }

    @Test fun `a pasted number with direction marks, a no-break hyphen and a no-break space shows 050-123-4567`() {
        val field = show()
        field.performTextInput("‎050‑123 4567")
        rule.waitForIdle()
        assertEquals("050-123-4567", field.editableText())
        assertEquals("0501234567", held)
        assertEquals("+972501234567", dev.omni.pilot.onboarding.normalizePhone(held))
    }

    @Test fun `a typed dash or letter changes nothing and sends nothing`() {
        val field = show("050")
        field.performTextInput("-")
        field.performTextInput("a")
        rule.waitForIdle()
        assertEquals("050", field.editableText())
        assertEquals("050", held)
        assertTrue("nothing was sent: $sent", sent.isEmpty())
    }

    @Test fun `a typed country code shows with a space and the national dashes`() {
        val field = show()
        field.performTextInput("+972501234567")
        rule.waitForIdle()
        assertEquals("+972 50-123-4567", field.editableText())
        assertEquals("+972501234567", held)
    }

    @Test fun `a seed that carries dashes or spaces is shown without error`() {
        val field = show("050-123 4567")
        rule.waitForIdle()
        assertEquals("050-123-4567", field.editableText())
    }

    @Test fun `in a Hebrew screen the field reads left to right`() {
        val field = show("0501234567")
        rule.waitForIdle()
        assertEquals(LayoutDirection.Ltr, field.fetchSemanticsNode().layoutInfo.layoutDirection)
        assertEquals("050-123-4567", field.editableText())
    }

    @Test fun `the empty focused field shows the example`() {
        val field = show()
        field.performClick()
        rule.waitForIdle()
        rule.onNodeWithText(PHONE_EXAMPLE).assertExists()
    }

    @Test fun `every offset of every typing case maps into range both ways and back`() {
        val cases = sharedVectors("phone-typing-vectors.json")
        assertTrue(cases.size >= 30)
        val wrong = mutableListOf<String>()
        for (o in cases) {
            val chars = o.getValue("chars").jsonPrimitive.content
            val shown = formatPhoneTyping(chars)
            val map = PhoneOffsets(shown)
            val transformed = PhoneTransformation.filter(androidx.compose.ui.text.AnnotatedString(chars))
            if (transformed.text.text != shown) wrong += "\"$chars\": drew \"${transformed.text.text}\", not \"$shown\""
            for (i in 0..chars.length) {
                val t = transformed.offsetMapping.originalToTransformed(i)
                if (t !in 0..shown.length) wrong += "\"$chars\": original $i -> $t outside 0..${shown.length}"
                else if (transformed.offsetMapping.transformedToOriginal(t) != i) wrong += "\"$chars\": original $i -> $t -> ${transformed.offsetMapping.transformedToOriginal(t)}"
                if (shown.take(t).count { it.isDigit() || it == '+' } != i) wrong += "\"$chars\": original $i lands at $t, not just after held character $i"
            }
            for (t in 0..shown.length) {
                val i = map.transformedToOriginal(t)
                if (i !in 0..chars.length) wrong += "\"$chars\": shown $t -> $i outside 0..${chars.length}"
            }
        }
        assertEquals("every offset is in range", emptyList<String>(), wrong)
    }

    @Test fun `the filter keeps the held characters and the cursor after the ones that stay`() {
        val f = filterPhoneInput(TextFieldValue("050-12", TextRange(6), composition = TextRange(0, 3)))
        assertEquals("05012", f.text)
        assertEquals(TextRange(5), f.selection)
        assertEquals(null, f.composition)
        val middle = filterPhoneInput(TextFieldValue("050-1a23", TextRange(6)))
        assertEquals("050123", middle.text)
        assertEquals(TextRange(4), middle.selection)
        val plus = filterPhoneInput(TextFieldValue("+97+2", TextRange(5)))
        assertEquals("+972", plus.text)
        assertEquals(TextRange(4), plus.selection)
    }
}
