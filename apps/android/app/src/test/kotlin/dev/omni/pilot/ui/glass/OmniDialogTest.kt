package dev.omni.pilot.ui.glass

import androidx.compose.material3.Text
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import org.robolectric.shadows.ShadowDialog
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w600dp-h900dp")
class OmniDialogTest {
    @get:Rule val rule = createComposeRule()

    @Test fun `title and close button show`() {
        rule.setOmni { OmniDialog(title = "Window title", onDismiss = {}) { Text("body") } }
        rule.onNodeWithText("Window title").assertIsDisplayed()
        rule.onNodeWithText("body").assertIsDisplayed()
        rule.onNodeWithTag("dialog-close").assertIsDisplayed()
    }

    @Config(sdk = [35], qualifiers = "w360dp-h800dp")
    @Test fun `a long English title shows in full and the close cross is level with its first line`() {
        val title = "Colour for this appointment type"
        rule.setOmni(dev.omni.pilot.strings.Lang.en) { OmniDialog(title = title, onDismiss = {}) { Text("body") } }
        rule.onNodeWithText(title).assertIsDisplayed()
        val t = rule.onNodeWithText(title).getBoundsInRoot()
        val x = rule.onNodeWithTag("dialog-close").getBoundsInRoot()
        // two lines at most; the cross is at the top of the row and the title starts within the cross's height
        assertTrue("title is ${t.bottom - t.top} tall", (t.bottom - t.top) <= 73.dp)
        assertTrue("cross top ${x.top} vs title top ${t.top}", t.top >= x.top && t.top < x.bottom)
    }

    @Test fun `close and back call onDismiss`() {
        var dismissed = 0
        rule.setOmni { OmniDialog(title = "T", onDismiss = { dismissed++ }) { Text("body") } }
        rule.onNodeWithTag("dialog-close").performClick()
        assertEquals(1, dismissed)
        @Suppress("DEPRECATION")
        rule.runOnUiThread { ShadowDialog.getLatestDialog().onBackPressed() }
        rule.waitForIdle()
        assertTrue("back dismisses", dismissed >= 2)
    }

    @Test fun `content is centred and at most 480 dp wide`() {
        rule.setOmni { OmniDialog(title = "T", onDismiss = {}) { Text("body") } }
        val b = rule.onNodeWithTag("dialog").getBoundsInRoot()
        val width = b.right - b.left
        assertTrue("width $width <= 480", width <= 480.dp)
        assertTrue("width $width > 300", width > 300.dp)
        assertTrue("centred: left ${b.left}, right ${b.right}", kotlin.math.abs((b.left - (600.dp - b.right)).value) < 1f)
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `actions stay under a scrolling body`() {
        rule.setOmni {
            OmniDialog(title = "T", onDismiss = {}, actions = { dev.omni.pilot.ui.OmniButton("Go", {}, androidx.compose.ui.Modifier.testTag("go")) }) {
                repeat(40) { Text("Row $it", androidx.compose.ui.Modifier.testTag("drow-$it")) }
            }
        }
        rule.onNodeWithTag("go").assertIsDisplayed()
        val go = rule.onNodeWithTag("go").getBoundsInRoot()
        val first = rule.onNodeWithTag("drow-0").getBoundsInRoot()
        assertTrue("go top ${go.top} below first row ${first.bottom}", go.top >= first.bottom)
        rule.onNodeWithTag("drow-39").performScrollTo()
        rule.onNodeWithTag("go").assertIsDisplayed()
        assertTrue("last row ${rule.onNodeWithTag("drow-39").getBoundsInRoot().bottom} above go ${go.top}", rule.onNodeWithTag("drow-39").getBoundsInRoot().bottom <= go.top + 0.5.dp)
    }

    @Test fun `a dialog without actions is unchanged`() {
        rule.setOmni { OmniDialog(title = "T", onDismiss = {}) { Text("body") } }
        rule.onNodeWithText("body").assertIsDisplayed()
        rule.onNodeWithTag("dialog").assertIsDisplayed()
    }
}
