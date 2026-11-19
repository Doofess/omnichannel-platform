package dev.omni.pilot.ui

import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Asserts the button tagged [tag] holds WhatsApp's logo (D460). */
internal fun ComposeTestRule.assertWhatsAppLogo(tag: String) {
    onNode(hasTestTag("button-logo") and hasAnyAncestor(hasTestTag(tag)), useUnmergedTree = true).assertExists()
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class WhatsAppButtonTest {
    @get:Rule val rule = createComposeRule()

    private fun logos() = rule.onAllNodes(hasTestTag("button-logo"), useUnmergedTree = true).fetchSemanticsNodes()

    @Test fun showsWordsAndOneLogo() {
        rule.setOmni(Lang.en) { WhatsAppButton("Message us", onClick = {}, modifier = Modifier.testTag("b")) }
        rule.onNodeWithText("Message us").assertIsDisplayed()
        assertEquals(1, logos().size)
        rule.onNodeWithTag("b").assertHasClickAction()
    }

    @Test fun readsOnlyTheWords() {
        rule.setOmni(Lang.en) { WhatsAppButton("Message us", onClick = {}, modifier = Modifier.testTag("b")) }
        val node = rule.onNodeWithTag("b").fetchSemanticsNode()
        assertEquals(listOf("Message us"), node.config.getOrNull(SemanticsProperties.Text)?.map { it.text })
        assertEquals(null, node.config.getOrNull(SemanticsProperties.ContentDescription))
    }

    @Test fun busyHidesLogoAndWords() {
        rule.setOmni(Lang.en) { WhatsAppButton("Message us", onClick = {}, busy = true, modifier = Modifier.testTag("b")) }
        rule.onNodeWithText("Message us").assertDoesNotExist()
        assertEquals(0, logos().size)
    }

    @Test fun disabledDoesNotClick() {
        var n = 0
        rule.setOmni(Lang.en) { WhatsAppButton("Message us", onClick = { n++ }, enabled = false, modifier = Modifier.testTag("b")) }
        rule.onNodeWithTag("b").performClick()
        assertEquals(0, n)
        // A disabled brand button fades but keeps its mark.
        assertEquals(1, logos().size)
    }

    @Test fun tallEnough() {
        rule.setOmni(Lang.en) { WhatsAppButton("Message us", onClick = {}, modifier = Modifier.testTag("b")) }
        rule.onNodeWithTag("b").assertHeightIsAtLeast(48.dp)
    }
}
