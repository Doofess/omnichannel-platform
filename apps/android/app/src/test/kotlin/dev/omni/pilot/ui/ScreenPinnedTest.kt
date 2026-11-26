package dev.omni.pilot.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.omni.pilot.testing.setOmni
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w360dp-h640dp")
class ScreenPinnedTest {
    @get:Rule val rule = createComposeRule()

    @After fun resetNote() {
        Feedback.setHeight(0)
    }

    private fun tall(pinned: (@androidx.compose.runtime.Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit)?, scrollEnabled: Boolean = true) {
        rule.setOmni {
            Screen(title = "Edit", scrollEnabled = scrollEnabled, pinned = pinned) {
                repeat(40) { Text("Row $it", Modifier.testTag("row-$it")) }
            }
        }
    }

    private val one: @androidx.compose.runtime.Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit = {
        OmniButton("Save", {}, Modifier.testTag("pin"))
    }

    private fun scrollToEnd() {
        rule.onNode(hasScrollAction()).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 100_000f) }
        rule.waitForIdle()
    }

    private fun bottom(tag: String): Dp = rule.onNodeWithTag(tag).getBoundsInRoot().bottom
    private fun top(tag: String): Dp = rule.onNodeWithTag(tag).getBoundsInRoot().top

    @Test fun `the pinned bar is shown without scrolling a tall page`() {
        tall(one)
        rule.onNodeWithTag("pin").assertIsDisplayed()
        rule.onNodeWithTag("screen-pinned").assertIsDisplayed()
    }

    @Test fun `the pinned bar sits above the tab bar`() {
        rule.setOmni {
            CompositionLocalProvider(LocalBottomInset provides 80.dp) {
                Screen(title = "Edit", pinned = one) { repeat(40) { Text("Row $it") } }
            }
        }
        val root = rule.onNodeWithTag("screen-pinned").getBoundsInRoot()
        val pinBottom = bottom("pin")
        // the root is 640 dp tall; the bar's own bottom padding is 12 dp on top of the 80 dp lift
        assertTrue("pin bottom $pinBottom", pinBottom <= 640.dp - 80.dp)
        assertTrue("bar reaches the frame's bottom: ${root.bottom}", root.bottom >= 639.dp)
    }

    @Test fun `the last row scrolls clear of the bar`() {
        tall(one)
        scrollToEnd()
        val rowBottom = bottom("row-39")
        val barTop = top("screen-pinned")
        assertTrue("row bottom $rowBottom vs bar top $barTop", rowBottom <= barTop + 0.5.dp)
    }

    @Test fun `a row scrolled to lands above the bar, not under it`() {
        tall(one)
        rule.onNodeWithTag("row-20").performScrollTo()
        assertTrue("row bottom ${bottom("row-20")} vs bar top ${top("screen-pinned")}", bottom("row-20") <= top("screen-pinned") + 0.5.dp)
    }

    @Test fun `a taller bar still leaves the last row clear`() {
        tall({
            OmniButton("Save", {}, Modifier.testTag("pin"))
            OmniButton("Second", {}, Modifier.testTag("pin2"))
        })
        val oneHeight = 12 + 48 + 8 + 48 + 12
        val b = rule.onNodeWithTag("screen-pinned").getBoundsInRoot()
        assertTrue("bar height ${b.bottom - b.top}", (b.bottom - b.top) >= oneHeight.dp)
        scrollToEnd()
        assertTrue("row bottom ${bottom("row-39")} vs bar top ${top("screen-pinned")}", bottom("row-39") <= top("screen-pinned") + 0.5.dp)
    }

    @Test fun `a feedback note lifts the bar`() {
        tall(one)
        val before = bottom("pin")
        val px = with(androidx.compose.ui.unit.Density(rule.density.density)) { 60.dp.roundToPx() }
        rule.runOnIdle { Feedback.setHeight(px) }
        rule.waitForIdle()
        assertEquals(60f, (before - bottom("pin")).value, 1f)
    }

    @Test fun `a page without pinned has no bar`() {
        tall(null)
        assertEquals(0, rule.onAllNodesWithTag("screen-pinned").fetchSemanticsNodes().size)
    }

    @Test fun `a held scroll keeps the bar`() {
        tall(one, scrollEnabled = false)
        rule.onNodeWithTag("pin").assertIsDisplayed()
    }

    @Test fun `a titleless page also pins`() {
        rule.setOmni { Screen(title = null, pinned = one) { Box(Modifier.fillMaxSize()) } }
        rule.onNodeWithTag("pin").assertIsDisplayed()
    }
}
