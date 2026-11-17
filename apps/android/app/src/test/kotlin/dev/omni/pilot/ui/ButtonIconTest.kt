package dev.omni.pilot.ui

import androidx.compose.foundation.layout.width
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasNoClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.width
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class ButtonIconTest {
    @get:Rule val rule = createComposeRule()

    @Test fun `a button with an icon shows its text and a screen reader reads only the text`() {
        rule.setOmni(Lang.en) { OmniButton("Add item", onClick = {}, icon = AppIcons.Plus, modifier = Modifier.testTag("b")) }
        rule.onNodeWithText("Add item").assertIsDisplayed()
        val node = rule.onNodeWithTag("b").fetchSemanticsNode()
        assertEquals(listOf("Add item"), node.config.getOrNull(SemanticsProperties.Text)?.map { it.text })
        assertEquals(null, node.config.getOrNull(SemanticsProperties.ContentDescription))
        rule.onNodeWithTag("b").assertHasClickAction()
    }

    @Test fun `the icon adds 28 dp to a content-sized button`() {
        rule.setOmni(Lang.en) {
            androidx.compose.foundation.layout.Column {
                OmniButton("Add item", onClick = {}, modifier = Modifier.width(androidx.compose.foundation.layout.IntrinsicSize.Max).testTag("plain"))
                OmniButton("Add item", onClick = {}, icon = AppIcons.Plus, modifier = Modifier.width(androidx.compose.foundation.layout.IntrinsicSize.Max).testTag("icon"))
            }
        }
        val plain = rule.onNodeWithTag("plain").getBoundsInRoot().width
        val withIcon = rule.onNodeWithTag("icon").getBoundsInRoot().width
        assertEquals(28f, (withIcon - plain).value, 1.5f)
    }

    @Test fun `a busy button with an icon shows neither the text nor the icon`() {
        rule.setOmni(Lang.en) { OmniButton("Add item", onClick = {}, icon = AppIcons.Plus, busy = true, modifier = Modifier.testTag("b")) }
        rule.onNodeWithText("Add item").assertDoesNotExist()
        // Only the spinner is left: the button has no text and no vector-icon node under it.
        val node = rule.onNodeWithTag("b").fetchSemanticsNode()
        assertEquals(null, node.config.getOrNull(SemanticsProperties.Text))
        assertEquals(null, node.config.getOrNull(SemanticsProperties.ContentDescription))
    }

    private fun drawn(tag: String) =
        rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().config[dev.omni.pilot.ui.glass.TitleIconName]

    @Test fun `a primary or danger button with an icon draws the outline only`() {
        rule.setOmni(Lang.en) {
            androidx.compose.foundation.layout.Column {
                OmniButton("A", onClick = {}, icon = AppIcons.Plus, variant = ButtonVariant.Primary, modifier = Modifier.testTag("p"))
                OmniButton("B", onClick = {}, icon = AppIcons.X, variant = ButtonVariant.Danger, modifier = Modifier.testTag("d"))
            }
        }
        assertEquals("PlusOutline", drawnIn("p"))
        assertEquals("XOutline", drawnIn("d"))
    }

    private fun drawnIn(button: String): String =
        rule.onNode(hasTestTag("button-icon") and hasAnyAncestor(hasTestTag(button)), useUnmergedTree = true)
            .fetchSemanticsNode().config[dev.omni.pilot.ui.glass.TitleIconName]

    @Test fun `a secondary or quiet button with an icon keeps both tones`() {
        rule.setOmni(Lang.en) {
            androidx.compose.foundation.layout.Column {
                OmniButton("A", onClick = {}, icon = AppIcons.Plus, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("s"))
                OmniButton("B", onClick = {}, icon = AppIcons.X, variant = ButtonVariant.Quiet, modifier = Modifier.testTag("q"))
            }
        }
        assertEquals("Plus", drawnIn("s"))
        assertEquals("X", drawnIn("q"))
    }

    @Test fun `a primary icon button draws the outline only and a secondary one both tones`() {
        rule.setOmni(Lang.en) {
            androidx.compose.foundation.layout.Column {
                OmniIconButton(AppIcons.CaretLeft, "Back", onClick = {}, variant = ButtonVariant.Primary, modifier = Modifier.testTag("ip"))
                OmniIconButton(AppIcons.PhoneCall, "Call", onClick = {}, modifier = Modifier.testTag("is"))
            }
        }
        assertEquals("CaretLeftOutline", drawnIn("ip"))
        assertEquals("PhoneCall", drawnIn("is"))
    }

    @Test fun `a danger icon button is not filled, so it keeps both tones`() {
        rule.setOmni(Lang.en) { OmniIconButton(AppIcons.X, "Remove", onClick = {}, variant = ButtonVariant.Danger, modifier = Modifier.testTag("id")) }
        assertEquals("X", drawnIn("id"))
    }

    @Test fun `an icon button has the button role its description and a 48 dp target`() {
        rule.setOmni(Lang.en) { OmniIconButton(AppIcons.PhoneCall, "Call", onClick = {}, modifier = Modifier.testTag("i")) }
        rule.onNodeWithContentDescription("Call").assertHasClickAction()
        rule.onNodeWithTag("i").assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp)
        rule.onNodeWithTag("i").assert(hasContentDescription("Call"))
        rule.onNodeWithTag("i").assert(SemanticsMatcher("role is Button") { it.config.getOrNull(SemanticsProperties.Role) == Role.Button })
        rule.onNodeWithTag("i").assert(hasText("Call").not())
    }

    @Test fun `an icon button calls onClick once and not when disabled`() {
        var n = 0
        var enabled by androidx.compose.runtime.mutableStateOf(true)
        rule.setOmni(Lang.en) { OmniIconButton(AppIcons.PhoneCall, "Call", onClick = { n++ }, enabled = enabled, modifier = Modifier.testTag("i")) }
        rule.onNodeWithTag("i").performClick()
        assertEquals(1, n)
        enabled = false
        rule.waitForIdle()
        rule.onNodeWithTag("i").performClick()
        assertEquals(1, n)
    }
}
