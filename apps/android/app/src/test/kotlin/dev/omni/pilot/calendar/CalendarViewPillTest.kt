package dev.omni.pilot.calendar

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.click
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.omni.pilot.appointments.CalendarView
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
class CalendarViewPillTest {
    @get:Rule val rule = createComposeRule()

    private val picked = mutableListOf<CalendarView>()

    private var shown by mutableStateOf(CalendarView.week)

    private fun show(view: CalendarView = CalendarView.week, lang: Lang = Lang.he, motion: Boolean = false) {
        shown = view
        rule.setOmni(lang) {
            androidx.compose.foundation.layout.Box(androidx.compose.ui.Modifier.fillMaxWidth().padding(16.dp), contentAlignment = androidx.compose.ui.Alignment.TopEnd) {
                CalendarViewPill(shown, onView = { picked += it }, motion = motion)
            }
        }
    }

    @Test fun `the view button shows the icon of the view on show`() {
        show()
        for (v in CalendarView.entries) {
            rule.runOnIdle { shown = v }
            rule.onNodeWithTag("calendar-view-icon-${v.name}", useUnmergedTree = true).assertExists()
            for (o in CalendarView.entries - v) rule.onAllNodesWithTag("calendar-view-icon-${o.name}", useUnmergedTree = true).assertCountEquals(0)
        }
    }

    @Test fun `the view button tells a screen reader the view on show`() {
        show(CalendarView.month)
        rule.onNodeWithTag("calendar-view-menu").assert(
            SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, hebrew(K.CALENDAR_VIEW_MONTH)),
        )
    }

    @Test fun `the panel lists Day, Week, Month and List in that order, each with its icon`() {
        show()
        rule.onNodeWithTag("calendar-view-menu").performClick()
        rule.waitForIdle()
        val tops = CalendarView.entries.map { v ->
            rule.onNodeWithTag("calendar-view-row-icon-${v.name}", useUnmergedTree = true).assertExists()
            rule.onNodeWithTag("calendar-view-${v.name}").fetchSemanticsNode().positionOnScreen.y
        }
        assertEquals(listOf(CalendarView.day, CalendarView.week, CalendarView.month, CalendarView.list), CalendarView.entries.toList())
        assertTrue("rows go down in order: $tops", tops.zipWithNext().all { (a, b) -> a < b })
    }

    @Test fun `only the view on show is selected and no row has a check mark`() {
        show(CalendarView.week)
        rule.onNodeWithTag("calendar-view-menu").performClick()
        rule.waitForIdle()
        for (v in CalendarView.entries) {
            if (v == CalendarView.week) rule.onNodeWithTag("calendar-view-${v.name}").assertIsSelected()
            else rule.onNodeWithTag("calendar-view-${v.name}").assertIsNotSelected()
            // A row holds its icon and its word, nothing else (a check mark would be a third child).
            val row = rule.onNodeWithTag("calendar-view-${v.name}", useUnmergedTree = true).fetchSemanticsNode()
            assertEquals("row ${v.name} children", 2, row.children.size)
        }
    }

    @Test fun `choosing a row calls onView and closes the panel`() {
        show()
        rule.onNodeWithTag("calendar-view-menu").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("calendar-view-month").performClick()
        rule.waitForIdle()
        assertEquals(listOf(CalendarView.month), picked)
        rule.onAllNodesWithTag("calendar-view-panel").assertCountEquals(0)
    }

    /** The panel's first frame: the popup's own composition takes a frame or two after the click. */
    private fun firstPanelWidth(): Int {
        repeat(10) {
            rule.mainClock.advanceTimeByFrame()
            if (rule.onAllNodesWithTag("calendar-view-panel").fetchSemanticsNodes().isNotEmpty()) return panelWidth()
        }
        return panelWidth()
    }

    private fun panelWidth() = rule.onNodeWithTag("calendar-view-panel").fetchSemanticsNode().size.width

    @Test fun `with motion on the panel starts at the pill's size`() {
        show(motion = true)
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("calendar-view-menu").performClick()
        val first = firstPanelWidth()
        rule.mainClock.advanceTimeBy(300)
        val full = panelWidth()
        assertTrue("first $first full $full", first < full)
    }

    @Test fun `a second tap on the pill while the panel opens closes it and picks nothing`() {
        show(motion = true)
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("calendar-view-menu").performClick()
        firstPanelWidth()
        rule.mainClock.advanceTimeByFrame()
        // The pill's own spot: the panel's top-end 48 dp, the start of the panel in Hebrew.
        rule.onNodeWithTag("calendar-view-panel").performTouchInput { click(Offset(24.dp.toPx(), 24.dp.toPx())) }
        rule.mainClock.advanceTimeBy(400)
        assertEquals(emptyList<CalendarView>(), picked)
        rule.onAllNodesWithTag("calendar-view-panel").assertCountEquals(0)
    }

    @Test fun `a tap just outside the panel, in its shadow's room, closes it`() {
        show()
        rule.onNodeWithTag("calendar-view-menu").performClick()
        rule.waitForIdle()
        // 4 dp past the panel's bottom edge: inside the popup window (it keeps 8 dp of room for the shadow), outside the panel.
        rule.onNodeWithTag("calendar-view-panel").performTouchInput { click(Offset(width / 2f, height + 4.dp.toPx())) }
        rule.waitForIdle()
        assertEquals(emptyList<CalendarView>(), picked)
        rule.onAllNodesWithTag("calendar-view-panel").assertCountEquals(0)
    }

    @Test fun `with motion on a row works once the panel is open`() {
        show(motion = true)
        rule.onNodeWithTag("calendar-view-menu").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("calendar-view-month").performClick()
        rule.waitForIdle()
        assertEquals(listOf(CalendarView.month), picked)
    }

    @Test fun `with motion off the panel is full size on the first frame`() {
        show(motion = false)
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("calendar-view-menu").performClick()
        val first = firstPanelWidth()
        rule.mainClock.advanceTimeBy(300)
        assertEquals(panelWidth(), first)
    }

    private fun cornerCheck(lang: Lang) {
        show(lang = lang)
        rule.onNodeWithTag("calendar-view-menu").performClick()
        rule.waitForIdle()
        val pill = rule.onNodeWithTag("calendar-view-menu").fetchSemanticsNode()
        val panel = rule.onNodeWithTag("calendar-view-panel").fetchSemanticsNode()
        val pp = pill.positionOnScreen
        val qp = panel.positionOnScreen
        assertEquals("tops", pp.y, qp.y, 1f)
        if (lang == Lang.en) assertEquals("right edges", pp.x + pill.size.width, qp.x + panel.size.width, 1f)
        else assertEquals("left edges", pp.x, qp.x, 1f)
    }

    @Test fun `the panel's top-end corner sits on the pill's top-end corner in Hebrew`() = cornerCheck(Lang.he)

    @Test fun `the panel's top-end corner sits on the pill's top-end corner in English`() = cornerCheck(Lang.en)
}
