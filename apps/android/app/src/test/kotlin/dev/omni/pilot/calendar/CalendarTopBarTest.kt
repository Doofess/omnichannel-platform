package dev.omni.pilot.calendar

import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import dev.omni.pilot.appointments.CalendarView
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.english
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.isolate
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class CalendarTopBarTest {
    @get:Rule val rule = createComposeRule()

    private val today = JerusalemTime.today()
    private val picked = mutableListOf<CalendarView>()
    private var todays = 0

    private fun show(
        view: CalendarView = CalendarView.month,
        selected: LocalDate = today,
        withToday: Boolean = false,
        lang: Lang = Lang.he,
        people: PeopleMenu? = null,
    ) = rule.setOmni(lang) {
        CalendarTopBar(view, selected, onView = { picked += it }, onToday = if (withToday) ({ todays++ }) else null, people = people)
    }

    private fun menu(chosen: String? = "provider-p1") = PeopleMenu(
        listOf(PersonEntry("provider-p1", "Noa Levi", "Noa Levi", "trainer", false), PersonEntry("provider-p2", "Dana", "Dana", "consultant", false)),
        chosen,
        onPick = {},
    )

    @Test fun `the chosen person's name shows as a line under the title`() {
        show(people = menu())
        rule.onNodeWithTag("calendar-person").assertTextEquals("Noa Levi")
        val t = rule.onNodeWithTag("calendar-title").fetchSemanticsNode()
        val p = rule.onNodeWithTag("calendar-person").fetchSemanticsNode()
        assertTrue("line top ${p.positionOnScreen.y} title bottom ${t.positionOnScreen.y + t.size.height}", p.positionOnScreen.y >= t.positionOnScreen.y + t.size.height - 1f)
    }

    @Test fun `without a people menu there is no name line`() {
        show()
        rule.onAllNodesWithTag("calendar-person").assertCountEquals(0)
    }

    @Test fun `a menu with no chosen entry has no name line`() {
        show(people = menu(chosen = null))
        rule.onAllNodesWithTag("calendar-person").assertCountEquals(0)
    }

    private fun title() = rule.onNodeWithTag("calendar-title")

    @Test fun `the month title has the Appointments icon beside it`() {
        show()
        rule.onNodeWithTag("title-icon", useUnmergedTree = true).assertExists()
    }

    @Test fun `the title icon shows today's day of the month`() {
        rule.setOmni(Lang.he) {
            androidx.compose.runtime.CompositionLocalProvider(
                dev.omni.pilot.ui.LocalNow provides { java.time.Instant.parse("2026-11-17T23:30:00Z") },
            ) { CalendarTopBar(CalendarView.month, today, onView = {}, onToday = null) }
        }
        val icon = rule.onNodeWithTag("title-icon", useUnmergedTree = true).fetchSemanticsNode()
        assertEquals(18, icon.config[dev.omni.pilot.ui.TodayIconDay])
    }

    @Test fun `the title of a month of this year is the month alone`() {
        show(selected = LocalDate.of(today.year, 3, 15))
        title().assertTextEquals(hebrew("calendar.month.3"))
    }

    @Test fun `the title of a month of another year carries the year`() {
        val y = today.year + 1
        show(selected = LocalDate.of(y, 3, 15))
        title().assertTextEquals(hebrew("calendar.month.3") + " " + isolate(y.toString()))
    }

    @Test fun `a week across two months gives both months with an en dash and a line break after it`() {
        var d = LocalDate.of(today.year, 2, 1)
        while (JerusalemTime.weekOf(d).let { it.first().monthValue == it.last().monthValue || it.last().year != today.year }) d = d.plusDays(1)
        val week = JerusalemTime.weekOf(d)
        show(view = CalendarView.week, selected = d)
        title().assertTextEquals(hebrew("calendar.month.${week.first().monthValue}") + "\u2013\u200B" + hebrew("calendar.month.${week.last().monthValue}"))
        // A screen reader is given the months with a plain en dash, without the zero-width space.
        title().assertContentDescriptionEquals(hebrew("calendar.month.${week.first().monthValue}") + "\u2013" + hebrew("calendar.month.${week.last().monthValue}"))
    }

    @Test fun `a week across a year end names both years`() {
        val y = today.year + 1
        // The week holding 31 December and 1 January of the year after next is across the year end unless 31 December is a Saturday.
        var d = LocalDate.of(y, 12, 28)
        while (JerusalemTime.weekOf(d).let { it.first().year == it.last().year }) d = d.plusDays(1)
        val week = JerusalemTime.weekOf(d)
        show(view = CalendarView.week, selected = d, lang = Lang.en)
        title().assertTextEquals(
            english("calendar.month.12") + " " + isolate(week.first().year.toString()) + TITLE_DASH + english("calendar.month.1") + " " + isolate(week.last().year.toString()),
        )
    }

    @Test fun `the list view titles the selected day's month`() {
        show(view = CalendarView.list, selected = LocalDate.of(today.year, 5, 9))
        title().assertTextEquals(hebrew("calendar.month.5"))
    }

    @Test fun `Today shows only with its handler, carries today's day number and its word, and calls it`() {
        show()
        rule.onAllNodesWithTag("calendar-today").assertCountEquals(0)
    }

    @Test fun `Today with a handler`() {
        show(withToday = true)
        rule.onNodeWithTag("calendar-today").assertContentDescriptionEquals(hebrew(K.APPOINTMENTS_TODAY))
        rule.onNode(hasText(today.dayOfMonth.toString()) and androidx.compose.ui.test.hasAnyAncestor(hasTestTag("calendar-today")), useUnmergedTree = true).assertExists()
        rule.onNodeWithTag("calendar-today").performClick()
        assertEquals(1, todays)
    }

    @Test fun `the view menu opens four items, marks the view on show and calls onView`() {
        show(view = CalendarView.week)
        rule.onNodeWithTag("calendar-view-menu").assertContentDescriptionEquals(hebrew(K.CALENDAR_VIEW_LABEL))
        rule.onAllNodesWithTag("calendar-view-day").assertCountEquals(0)
        rule.onNodeWithTag("calendar-view-menu").performClick()
        for (v in CalendarView.entries) rule.onNodeWithTag("calendar-view-${v.name}").assertExists()
        rule.onNodeWithTag("calendar-view-week").assertIsSelected()
        rule.onNodeWithTag("calendar-view-month").performClick()
        assertEquals(listOf(CalendarView.month), picked)
    }

    @Test fun `in Hebrew the title is right of the buttons and in English left of them`() {
        show(withToday = true)
        fun x(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot.center.x
        assertTrue(x("calendar-title") > x("calendar-view-menu"))
        assertTrue("the view menu is the last button", x("calendar-today") > x("calendar-view-menu"))
    }

    @Test fun `in English the title is left of the buttons`() {
        show(withToday = true, lang = Lang.en)
        fun x(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot.center.x
        assertTrue(x("calendar-title") < x("calendar-today"))
        assertTrue(x("calendar-today") < x("calendar-view-menu"))
    }

    @Test fun `todayIsAway follows the view's period`() {
        val sel = LocalDate.of(2026, 11, 4)
        assertTrue(!todayIsAway(CalendarView.day, sel, sel))
        assertTrue(todayIsAway(CalendarView.day, sel, sel.plusDays(1)))
        // The week of Sunday 25 October to Saturday 31 October crosses no month end; 29 Nov to 5 Dec does.
        val across = LocalDate.of(2026, 12, 2)
        assertTrue(!todayIsAway(CalendarView.week, across, LocalDate.of(2026, 11, 29)))
        assertTrue(!todayIsAway(CalendarView.week, across, LocalDate.of(2026, 12, 5)))
        assertTrue(todayIsAway(CalendarView.week, across, LocalDate.of(2026, 11, 28)))
        assertTrue(todayIsAway(CalendarView.week, across, LocalDate.of(2026, 12, 6)))
        assertTrue(!todayIsAway(CalendarView.month, LocalDate.of(2026, 12, 31), LocalDate.of(2026, 12, 1)))
        assertTrue(todayIsAway(CalendarView.month, LocalDate.of(2026, 12, 31), LocalDate.of(2027, 1, 1)))
        assertTrue(todayIsAway(CalendarView.month, LocalDate.of(2027, 1, 1), LocalDate.of(2026, 1, 1)))
        assertTrue(!todayIsAway(CalendarView.list, sel, sel))
        assertTrue(!todayIsAway(CalendarView.list, sel, sel.plusYears(1)))
    }
}
