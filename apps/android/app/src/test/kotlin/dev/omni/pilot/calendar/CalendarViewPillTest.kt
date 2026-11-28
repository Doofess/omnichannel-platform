package dev.omni.pilot.calendar

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.click
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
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
    private val pickedPeople = mutableListOf<String>()

    private fun menu(n: Int = 3, chosen: String? = "provider-p1"): PeopleMenu = PeopleMenu(
        entries = listOf(
            PersonEntry("tours-mine", "My tours", "Tours, mine", "receptionist", true),
            PersonEntry("tours-g2", "Tour \u00b7 Dana", "Tours, Dana", "receptionist", true),
        ) + (1..n).map { PersonEntry("provider-p$it", "Person $it", "Spoken $it", if (it == 2) "consultant" else "trainer", false) },
        chosen = chosen,
        onPick = { pickedPeople += it },
    )

    private var shown by mutableStateOf(CalendarView.week)

    private var searches = 0

    private fun show(view: CalendarView = CalendarView.week, lang: Lang = Lang.he, motion: Boolean = false, people: PeopleMenu? = null, search: Boolean = false) {
        shown = view
        rule.setOmni(lang) {
            androidx.compose.foundation.layout.Box(androidx.compose.ui.Modifier.fillMaxWidth().padding(16.dp), contentAlignment = androidx.compose.ui.Alignment.TopEnd) {
                CalendarViewPill(shown, onView = { picked += it }, people = people, onSearch = if (search) ({ searches++ }) else null, motion = motion)
            }
        }
    }

    private var peopleState by mutableStateOf<PeopleMenu?>(null)

    /** Like [show], with the people menu read from [peopleState], so a test can take it away while the panel is open. */
    private fun showWithPeopleState(menu: PeopleMenu?) {
        peopleState = menu
        rule.setOmni(Lang.he) {
            androidx.compose.foundation.layout.Box(androidx.compose.ui.Modifier.fillMaxWidth().padding(16.dp), contentAlignment = androidx.compose.ui.Alignment.TopEnd) {
                CalendarViewPill(shown, onView = { picked += it }, people = peopleState, motion = false)
            }
        }
    }

    @Test fun `without onSearch there is no search segment`() {
        show()
        rule.onAllNodesWithTag("calendar-search").assertCountEquals(0)
    }

    @Test fun `the search segment shows only with onSearch, and is heard as its word`() {
        show(search = true)
        rule.onNodeWithTag("calendar-search").assertContentDescriptionEquals(hebrew(K.APPOINTMENTS_SEARCH_OPEN))
        val box = rule.onNodeWithTag("calendar-search").fetchSemanticsNode().size
        assertEquals(48, (box.width / rule.density.density).toInt())
        assertEquals(48, (box.height / rule.density.density).toInt())
        rule.onNodeWithTag("calendar-search").performClick()
        assertEquals(1, searches)
    }

    private fun segmentOrder(): List<Float> {
        fun x(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot.center.x
        return listOf(x("calendar-search"), x("calendar-people"), x("calendar-view-menu"))
    }

    @Test fun `search comes first in reading order, rightmost in Hebrew`() {
        show(lang = Lang.he, people = menu(), search = true)
        val order = segmentOrder()
        assertEquals("order $order", order.sortedDescending(), order)
        assertEquals(3, order.distinct().size)
    }

    @Test fun `search comes first in reading order, leftmost in English`() {
        show(lang = Lang.en, people = menu(), search = true)
        val order = segmentOrder()
        assertEquals("order $order", order.sorted(), order)
        assertEquals(3, order.distinct().size)
    }

    @Test fun `pressing search while a panel is open closes the panel and calls onSearch`() {
        show(search = true)
        rule.onNodeWithTag("calendar-view-menu").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("calendar-view-panel").assertExists()
        // The panel's window lies over the pill, so the button is pressed through its semantics.
        rule.onNodeWithTag("calendar-search").performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        rule.waitForIdle()
        rule.onAllNodesWithTag("calendar-view-panel").assertCountEquals(0)
        assertEquals(1, searches)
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

    private fun top(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().positionOnScreen.y

    private fun openPeople() {
        rule.onNodeWithTag("calendar-people").performClick()
        rule.waitForIdle()
    }

    @Test fun `without people the pill is the view icon alone`() {
        show()
        rule.onAllNodesWithTag("calendar-people").assertCountEquals(0)
    }

    private fun orderCheck(lang: Lang) {
        show(lang = lang, people = menu())
        val p = rule.onNodeWithTag("calendar-people").fetchSemanticsNode().positionOnScreen.x
        val v = rule.onNodeWithTag("calendar-view-menu").fetchSemanticsNode().positionOnScreen.x
        if (lang == Lang.he) assertTrue("people $p view $v", p > v) else assertTrue("people $p view $v", p < v)
    }

    @Test fun `the people icon comes before the view icon in reading order in Hebrew`() = orderCheck(Lang.he)

    @Test fun `the people icon comes before the view icon in reading order in English`() = orderCheck(Lang.en)

    @Test fun `the people icon tells the chosen name as its state`() {
        show(people = menu())
        rule.onNodeWithTag("calendar-people").assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "Spoken 1"))
    }

    @Test fun `the people panel lists the tour entries first, then the providers in order, the chosen one selected`() {
        show(people = menu())
        openPeople()
        val tops = listOf("tours-mine", "tours-g2", "provider-p1", "provider-p2", "provider-p3").map { top(it) }
        assertTrue("rows go down in order: $tops", tops.zipWithNext().all { (a, b) -> a < b })
        rule.onNodeWithTag("provider-p1").assertIsSelected()
        for (t in listOf("tours-mine", "tours-g2", "provider-p2", "provider-p3")) rule.onNodeWithTag(t).assertIsNotSelected()
    }

    @Test fun `each person row shows its role icon`() {
        show(people = menu())
        openPeople()
        for ((row, role) in listOf("tours-mine" to "receptionist", "provider-p1" to "trainer", "provider-p2" to "consultant")) {
            rule.onNode(hasTestTag("role-icon-$role") and hasAnyAncestor(hasTestTag(row)), useUnmergedTree = true).assertExists()
        }
    }

    @Test fun `choosing a person picks its tag and closes the panel`() {
        show(people = menu())
        openPeople()
        rule.onNodeWithTag("provider-p3").performClick()
        rule.waitForIdle()
        assertEquals(listOf("provider-p3"), pickedPeople)
        assertEquals(emptyList<CalendarView>(), picked)
        rule.onAllNodesWithTag("calendar-people-panel").assertCountEquals(0)
    }

    @Test fun `a long people list scrolls in a panel at most 60 percent of the window tall and opens with the chosen row in view`() {
        show(people = menu(30, chosen = "provider-p30"))
        openPeople()
        val h = with(rule.density) { rule.onNodeWithTag("calendar-people-panel").fetchSemanticsNode().size.height.toDp().value }
        assertTrue("panel height $h dp", h <= 0.6f * 800f + 1f)
        rule.onNodeWithTag("provider-p30").assertIsDisplayed()
    }

    @Test fun `with motion on a second tap while the people panel opens picks nothing`() {
        show(motion = true, people = menu())
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("calendar-people").performClick()
        var frames = 0
        do {
            rule.mainClock.advanceTimeByFrame()
            frames++
        } while (rule.onAllNodesWithTag("calendar-people-panel").fetchSemanticsNodes().isEmpty() && frames < 10)
        rule.mainClock.advanceTimeByFrame()
        rule.onNodeWithTag("calendar-people-panel").performTouchInput { click(Offset(24.dp.toPx(), 24.dp.toPx())) }
        rule.mainClock.advanceTimeBy(400)
        assertEquals(emptyList<String>(), pickedPeople)
        rule.onAllNodesWithTag("calendar-people-panel").assertCountEquals(0)
    }

    @Test fun `a people panel shrinking after a choice still shows the people, not the views`() {
        show(motion = true, people = menu())
        rule.onNodeWithTag("calendar-people").performClick()
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("provider-p3").performClick()
        repeat(5) {
            rule.mainClock.advanceTimeByFrame()
            rule.onAllNodesWithTag("calendar-view-panel").assertCountEquals(0)
            rule.onAllNodesWithTag("calendar-view-day", useUnmergedTree = true).assertCountEquals(0)
        }
        rule.onNodeWithTag("calendar-people-panel").assertExists()
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        rule.onAllNodesWithTag("calendar-people-panel").assertCountEquals(0)
        assertEquals(listOf("provider-p3"), pickedPeople)
    }

    @Test fun `pressing the people icon while the view panel shrinks turns it into the people panel at once`() {
        show(motion = true, people = menu())
        rule.onNodeWithTag("calendar-view-menu").performClick()
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("calendar-view-week").performClick()
        rule.mainClock.advanceTimeByFrame()
        rule.onNodeWithTag("calendar-people").performClick()
        rule.mainClock.advanceTimeByFrame()
        rule.onNodeWithTag("calendar-people-panel").assertExists()
        rule.onAllNodesWithTag("calendar-view-panel").assertCountEquals(0)
        rule.onNode(hasTestTag("provider-p1") and hasAnyAncestor(hasTestTag("calendar-people-panel")), useUnmergedTree = true).assertExists()
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        rule.onNodeWithTag("calendar-people-panel").assertExists()
    }

    @Test fun `a people menu that goes away closes the people panel`() {
        showWithPeopleState(menu())
        openPeople()
        rule.onNodeWithTag("calendar-people-panel").assertExists()
        rule.runOnIdle { peopleState = null }
        rule.waitForIdle()
        rule.onAllNodesWithTag("calendar-people-panel").assertCountEquals(0)
        rule.onAllNodesWithTag("calendar-view-panel").assertCountEquals(0)
    }

    @Test fun `a person row heard as it reads has no description of its own, and a tour entry keeps its spoken words`() {
        show(people = PeopleMenu(
            listOf(
                PersonEntry("tours-g2", "Tour · Dana", "Tour, Dana", "receptionist", true),
                PersonEntry("provider-p1", "Dana Levi", "Dana Levi", "trainer", false),
            ),
            "provider-p1",
        ) {})
        openPeople()
        rule.onNodeWithTag("provider-p1").assert(SemanticsMatcher.keyNotDefined(SemanticsProperties.ContentDescription))
        rule.onNodeWithTag("tours-g2").assert(SemanticsMatcher.expectValue(SemanticsProperties.ContentDescription, listOf("Tour, Dana")))
    }
}
