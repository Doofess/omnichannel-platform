package dev.omni.pilot.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.style.ResolvedTextDirection
import androidx.compose.ui.unit.LayoutDirection
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class TextFieldTest {
    @get:Rule val rule = createComposeRule()

    private fun SemanticsNodeInteraction.layout(): TextLayoutResult {
        val results = mutableListOf<TextLayoutResult>()
        fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!.invoke(results)
        return results.first()
    }

    @Test fun `a Hebrew error under a left-to-right field is laid out right to left`() {
        val error = hebrew(K.BRANCH_LOCATION_SHORT_LINK)
        rule.setOmni(Lang.he) {
            OmniTextField(value = "https://maps.app.goo.gl/abc", onValueChange = {}, label = "קישור", ltr = true, error = error)
        }
        val layout = rule.onNodeWithText(error, useUnmergedTree = true).layout()
        assertEquals(LayoutDirection.Rtl, layout.layoutInput.layoutDirection)
        assertEquals(ResolvedTextDirection.Rtl, layout.getParagraphDirection(0))
    }

    @Test fun `a short Hebrew error under a left-to-right field spans the field and ends on its right`() {
        val error = "שגיאה"
        rule.setOmni(Lang.he) {
            OmniTextField(value = "+972501234567", onValueChange = {}, label = "טלפון", ltr = true, error = error, modifier = Modifier.testTag("field"))
        }
        val field = rule.onNodeWithTag("field").fetchSemanticsNode().boundsInRoot
        val node = rule.onNodeWithText(error, useUnmergedTree = true)
        val box = node.fetchSemanticsNode().boundsInRoot
        val line = node.layout()
        assertTrue("error box ${box.left}..${box.right} in a field ${field.left}..${field.right}", box.width > field.width / 2)
        assertTrue("line ends at ${line.getLineRight(0)} of ${line.size.width}", line.getLineRight(0) >= line.size.width - 1)
    }

    @Test fun `a Hebrew label with Latin words over a left-to-right field is laid out right to left`() {
        val label = "הדבקת קישור של Google Maps"
        rule.setOmni(Lang.he) {
            OmniTextField(value = "https://maps.app.goo.gl/abc", onValueChange = {}, label = label, ltr = true)
        }
        val layout = rule.onNodeWithText(label, useUnmergedTree = true).layout()
        assertEquals(LayoutDirection.Rtl, layout.layoutInput.layoutDirection)
    }

    @Test fun `the typed text of a left-to-right field stays left to right`() {
        rule.setOmni(Lang.he) {
            OmniTextField(value = "+972501234567", onValueChange = {}, label = "טלפון", ltr = true, error = "שגיאה")
        }
        val layout = rule.onNodeWithText("+972501234567", useUnmergedTree = true).layout()
        assertEquals(LayoutDirection.Ltr, layout.layoutInput.layoutDirection)
    }

    /** Stands in for a model whose StateFlow answers [echoMs] late: it receives each change, optionally filters it, and sets `value` after the delay. */
    private class LateModel(val echoMs: Long, val filter: (String) -> String = { it }) {
        var value by mutableStateOf("")
        val sent = mutableListOf<String>()
    }

    private fun setHost(model: LateModel, maxLength: Int? = null) {
        rule.mainClock.autoAdvance = false
        rule.setOmni(Lang.en) {
            val scope = rememberCoroutineScope()
            OmniTextField(
                value = model.value,
                onValueChange = { text ->
                    model.sent += text
                    scope.launch {
                        delay(model.echoMs)
                        model.value = model.filter(text)
                    }
                },
                label = "field",
                maxLength = maxLength,
                modifier = Modifier.testTag("field"),
            )
        }
    }

    private fun shown(): String = rule.onNodeWithTag("field").fetchSemanticsNode().config[SemanticsProperties.EditableText].text

    private fun type(key: String) {
        rule.onNodeWithTag("field").performTextInput(key)
        rule.mainClock.advanceTimeBy(FRAME_MS)
    }

    private fun advance(ms: Long) = rule.mainClock.advanceTimeBy(ms)

    @Test fun lagging_echo_keeps_the_typed_text() {
        val model = LateModel(echoMs = 100)
        setHost(model)
        type("a")
        type("b")
        assertEquals("ab", shown())
        advance(4 * FRAME_MS)
        assertEquals("the model has not answered yet", "", model.value)
        assertEquals("ab", shown())
        advance(FRAME_MS)
        assertEquals("the echo of a arrived", "a", model.value)
        assertEquals("ab", shown())
        advance(500)
        assertEquals("ab", model.value)
        assertEquals("ab", shown())
        assertEquals(listOf("a", "ab"), model.sent)
    }

    @Test fun model_reset_replaces_local_text() {
        val model = LateModel(echoMs = 100)
        setHost(model)
        type("a")
        type("b")
        advance(500)
        assertEquals("ab", shown())
        rule.runOnUiThread {
            model.value = ""
            Snapshot.sendApplyNotifications()
        }
        advance(FRAME_MS)
        assertEquals("", shown())
    }

    @Test fun filtering_model_converges() {
        val model = LateModel(echoMs = FRAME_MS) { text -> text.filter { it.isDigit() } }
        setHost(model)
        type("1")
        type("2")
        type("x")
        assertEquals("the model holds 12 and its value did not change", "12", model.value)
        assertEquals("12x", shown())
        advance(SETTLE_MS + FRAME_MS)
        assertEquals("12", shown())
    }

    @Test fun filtered_key_then_more_typing_adopts_the_rewrite_once_typing_pauses() {
        val model = LateModel(echoMs = FRAME_MS) { text -> text.filter { it.isDigit() } }
        setHost(model)
        type("1")
        type("2")
        type("x")
        type("3")
        advance(FRAME_MS)
        assertEquals("123", model.value)
        assertEquals("the rewrite waits while the person types", "12x3", shown())
        advance(SETTLE_MS + FRAME_MS)
        assertEquals("123", shown())
    }

    @Test fun rewriting_model_keeps_fast_typing() {
        val model = LateModel(echoMs = FRAME_MS) { text -> text.filter { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }.uppercase() }
        setHost(model)
        "7e61d9".forEach { type(it.toString()) }
        // The last echo lands a frame or two after the last key and restarts the window.
        advance(SETTLE_MS + 4 * FRAME_MS)
        assertEquals("7E61D9", shown())
        assertEquals("7E61D9", model.value)
    }

    @Test fun reset_while_typing_lands_after_the_pause() {
        val model = LateModel(echoMs = FRAME_MS)
        setHost(model)
        type("a")
        type("b")
        advance(FRAME_MS)
        rule.runOnUiThread {
            model.value = ""
            Snapshot.sendApplyNotifications()
        }
        advance(100)
        assertEquals("the reset waits while the person is typing", "ab", shown())
        advance(SETTLE_MS)
        assertEquals("", shown())
    }

    @Test fun a_pasted_text_that_the_model_filters_is_adopted_at_once() {
        val model = LateModel(echoMs = FRAME_MS) { text -> text.filter { it.isDigit() } }
        setHost(model)
        type("12-345")
        advance(FRAME_MS)
        assertEquals("12345", shown())
    }

    @Test fun max_length_still_applies() {
        val model = LateModel(echoMs = FRAME_MS)
        setHost(model, maxLength = 3)
        "abcd".forEach { type(it.toString()) }
        advance(100)
        assertEquals("abc", shown())
        assertEquals("abc", model.value)
        assertEquals(listOf("a", "ab", "abc"), model.sent)
    }

    private companion object {
        const val FRAME_MS = 16L
        const val SETTLE_MS = 300L
    }
}
