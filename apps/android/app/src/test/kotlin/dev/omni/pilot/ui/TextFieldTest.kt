package dev.omni.pilot.ui

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.style.ResolvedTextDirection
import androidx.compose.ui.unit.LayoutDirection
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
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
}
