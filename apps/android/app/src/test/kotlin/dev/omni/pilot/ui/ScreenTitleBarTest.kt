package dev.omni.pilot.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The glass title bar's subtitle, its end actions and the content padding that follows the bar's measured height (S36, S25). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ScreenTitleBarTest {
    @get:Rule val rule = createComposeRule()

    // Two lines but not three in the 208 dp the title gets at a 240 dp width (real text, native graphics).
    private val longTitle = "Gold's Gym Landmark TLV"

    // Three or more lines in that same width.
    private val veryLongTitle = "Gold's Gym Landmark TLV Sarona Market Branch Tel Aviv-Yafo"
    private val veryLongSubtitle = "HaArba'a St 13, Tel Aviv-Yafo, Israel, Sarona Market, second floor, entrance B"

    private fun bounds(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot

    private fun layoutOf(tag: String): TextLayoutResult {
        val out = mutableListOf<TextLayoutResult>()
        rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().config
            .getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(out)
        return out.single()
    }

    private fun dp(value: Int) = with(rule.density) { value.dp.toPx() }

    @Composable private fun first() = Box(Modifier.fillMaxWidth().height(10.dp).testTag("first"))

    @Test fun `a subtitle shows under the title`() {
        rule.setOmni { Screen(title = "Name", subtitle = "Address") { first() } }
        rule.onNodeWithTag("top-bar-subtitle", useUnmergedTree = true).assertTextEquals("Address")
        assertTrue(bounds("top-bar-subtitle").top >= bounds("top-bar-title").bottom - 1f)
    }

    @Test fun `with a subtitle a long title wraps to every line it needs, three or more, without an ellipsis`() {
        rule.setOmni { Screen(title = veryLongTitle, subtitle = "Address", modifier = Modifier.width(240.dp)) { first() } }
        val layout = layoutOf("top-bar-title")
        assertTrue("the title takes ${layout.lineCount} lines", layout.lineCount >= 3)
        assertFalse(layout.hasVisualOverflow)
        assertTrue((0 until layout.lineCount).none { layout.isLineEllipsized(it) })
    }

    @Test fun `without a subtitle the title keeps one line`() {
        rule.setOmni { Screen(title = longTitle, modifier = Modifier.width(240.dp)) { first() } }
        val layout = layoutOf("top-bar-title")
        assertEquals(1, layout.lineCount)
        assertTrue(layout.isLineEllipsized(0))
    }

    @Test fun `the content starts 8 dp under a two-line bar with a subtitle`() {
        rule.setOmni { Screen(title = longTitle, subtitle = "Address", modifier = Modifier.width(240.dp)) { first() } }
        val bar = bounds("screen-top-bar")
        assertTrue("the bar is ${bar.height} px", bar.height > dp(56))
        assertEquals(bar.bottom + dp(8), bounds("first").top, 1f)
    }

    @Test fun `a plain title bar keeps the content at 56 plus 8 dp`() {
        rule.setOmni { Screen(title = "Name") { first() } }
        assertEquals(dp(64), bounds("first").top, 1f)
    }

    // Only a bar with a subtitle puts its icons and actions on the title's first line; every other bar stays centred.
    @Test fun `without a subtitle the actions stay centred in the bar`() {
        rule.setOmni { Screen(title = "Name", actions = { Box(Modifier.size(40.dp).testTag("a")) }) { first() } }
        rule.waitForIdle()
        val bar = bounds("screen-top-bar")
        val action = bounds("a")
        assertEquals((bar.top + bar.bottom) / 2, (action.top + action.bottom) / 2, 1f)
    }

    // Review round 10: the first line's height comes from the title's text style before layout, not from its layout result, so
    // the icons are on the first line in the very frame the subtitle appears (they used to jump one frame later). A 24 dp action
    // (not 40) so a miss shows: placed at the top it would sit 10 dp above the first line's centre.
    @Test fun `in the first frame after a subtitle appears the action is already on the title's first line`() {
        var subtitle by mutableStateOf<String?>(null)
        rule.setOmni(Lang.en) {
            Screen(title = "Name", subtitle = subtitle, actions = { Box(Modifier.size(24.dp).testTag("a")) }) { first() }
        }
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        subtitle = "Address"
        rule.runOnUiThread { Snapshot.sendApplyNotifications() }
        rule.mainClock.advanceTimeByFrame()
        assertEquals("Address", rule.onNodeWithTag("top-bar-subtitle", useUnmergedTree = true).fetchSemanticsNode().config[SemanticsProperties.Text].single().text)
        val layout = layoutOf("top-bar-title")
        val firstLineCentre = bounds("top-bar-title").top + (layout.getLineTop(0) + layout.getLineBottom(0)) / 2
        val action = bounds("a")
        assertEquals("the action's centre is on the first line in the first frame", firstLineCentre, (action.top + action.bottom) / 2, dp(2))
    }

    @Test fun `in Hebrew actions sit at the left end of the bar`() {
        rule.setOmni(Lang.he) { Screen(title = "Name", actions = { Box(Modifier.size(40.dp).testTag("a")) }) { first() } }
        assertTrue(bounds("a").left < bounds("top-bar-title").left)
    }

    @Test fun `in English actions sit at the right end of the bar`() {
        rule.setOmni(Lang.en) { Screen(title = "Name", actions = { Box(Modifier.size(40.dp).testTag("a")) }) { first() } }
        assertTrue(bounds("a").right > bounds("top-bar-title").right)
    }

    @Test fun `a long subtitle wraps to every line it needs, three or more, without an ellipsis`() {
        rule.setOmni(Lang.en) { Screen(title = "Name", subtitle = veryLongSubtitle, modifier = Modifier.width(240.dp)) { first() } }
        val layout = layoutOf("top-bar-subtitle")
        assertTrue("the subtitle takes ${layout.lineCount} lines", layout.lineCount >= 3)
        assertFalse(layout.hasVisualOverflow)
        assertFalse((0 until layout.lineCount).any { layout.isLineEllipsized(it) })
    }

    @Test fun `with a subtitle the bar takes at most 40 percent of the frame and the content starts under it`() {
        val longSubtitle = generateSequence { "HaArba'a St 13, Tel Aviv-Yafo, Israel" }.take(10).joinToString(", ").take(300)
        assertEquals(300, longSubtitle.length)
        rule.setOmni(Lang.en) {
            Box(Modifier.height(400.dp)) { Screen(title = "Name", subtitle = longSubtitle, modifier = Modifier.width(240.dp)) { first() } }
        }
        rule.waitForIdle()
        val bar = bounds("screen-top-bar")
        assertTrue("the bar is ${bar.height} px of ${dp(400)}", bar.height <= dp(400) * 0.4f + 1f)
        assertEquals(bar.bottom + dp(8), bounds("first").top, 1f)
        val layout = layoutOf("top-bar-subtitle")
        assertEquals(longSubtitle, layout.layoutInput.text.text)
        assertTrue("the subtitle is cut", (0 until layout.lineCount).none { layout.isLineEllipsized(it) })
    }

    // The bar's text scrolls only while it overflows the 40% cap; a scroll modifier that is merely switched off still takes a
    // drag that starts on the title, so it must be absent when the text fits (review round 8).
    @Test fun `the bar's text scrolls only while it overflows the cap, and a drag on the title reaches the page when it fits`() {
        val longSubtitle = generateSequence { "HaArba'a St 13, Tel Aviv-Yafo, Israel" }.take(10).joinToString(", ").take(300)
        var subtitle by mutableStateOf(longSubtitle)
        rule.setOmni(Lang.en) {
            Box(Modifier.height(400.dp)) {
                Screen(title = "Name", subtitle = subtitle, modifier = Modifier.width(240.dp)) { Box(Modifier.fillMaxWidth().height(2000.dp).testTag("first")) }
            }
        }
        fun config() = rule.onNodeWithTag("top-bar-text", useUnmergedTree = true).fetchSemanticsNode().config
        rule.waitForIdle()
        assertTrue("it overflows, so it scrolls", (config().getOrNull(SemanticsProperties.VerticalScrollAxisRange)?.maxValue?.invoke() ?: 0f) > 0f)
        assertTrue(bounds("screen-top-bar").height <= dp(400) * 0.4f + 1f)

        subtitle = "Address"
        rule.waitForIdle()
        assertEquals("it fits, so it does not scroll", null, config().getOrNull(SemanticsActions.ScrollBy))
        assertEquals(null, config().getOrNull(SemanticsProperties.VerticalScrollAxisRange))
        val bar = bounds("screen-top-bar")
        assertTrue("the bar shrank to its text: ${bar.height} px", bar.height < dp(400) * 0.4f)
        assertEquals(bar.bottom + dp(8), bounds("first").top, 1f)
        val before = bounds("first").top
        rule.onNodeWithTag("top-bar-title", useUnmergedTree = true).performTouchInput { swipe(center, center + Offset(0f, -dp(60)), 300) }
        rule.waitForIdle()
        assertTrue("a drag on the title scrolled the page by ${before - bounds("first").top} px", before - bounds("first").top > dp(20))

        subtitle = longSubtitle
        rule.waitForIdle()
        assertTrue("it overflows again, so it scrolls again", config().getOrNull(SemanticsActions.ScrollBy) != null)
        assertTrue(bounds("screen-top-bar").height <= dp(400) * 0.4f + 1f)
    }

    // The frame measures the bar, then composes the body with its height; a new size (the keyboard, a turn of the phone)
    // must measure the page again without composing the page's own content again.
    @Test fun `measuring the screen at a new size does not compose its content again`() {
        var compositions = 0
        val heightPx = mutableIntStateOf(0)
        rule.setOmni {
            Box(
                Modifier.fillMaxWidth().layout { measurable, constraints ->
                    val h = if (heightPx.intValue > 0) heightPx.intValue else constraints.maxHeight
                    val placeable = measurable.measure(constraints.copy(minHeight = h, maxHeight = h))
                    layout(placeable.width, placeable.height) { placeable.place(0, 0) }
                },
            ) {
                Screen(title = "Name", subtitle = "Address", modifier = Modifier.testTag("screen")) {
                    compositions++
                    first()
                }
            }
        }
        rule.waitForIdle()
        val composed = compositions
        assertTrue(composed > 0)
        for (h in listOf(700, 600, 500)) {
            heightPx.intValue = with(rule.density) { h.dp.roundToPx() }
            rule.waitForIdle()
            // The page really was measured again at the new size.
            assertEquals(dp(h), bounds("screen").height, 1f)
        }
        assertEquals("the content was composed again at a new size", composed, compositions)
    }
}
