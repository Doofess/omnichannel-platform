package dev.omni.pilot.calendar

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import dev.omni.pilot.appointments.CalendarView
import dev.omni.pilot.shell.LocalOpenMenu
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.setOmni
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The month title and its icon on a 320 dp phone (288 dp between the screen's paddings), measured with real text
 * (native graphics): the icon of D437 never costs the title its last words.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CalendarTopBarFitTest {
    @get:Rule val rule = createComposeRule()

    private fun show(view: CalendarView, selected: LocalDate, lang: Lang) = rule.setOmni(lang) {
        Box(Modifier.width(288.dp)) { CalendarTopBar(view, selected, onView = {}, onToday = {}) }
    }

    private fun titleIsCut(): Boolean {
        val out = mutableListOf<TextLayoutResult>()
        rule.onNodeWithTag("calendar-title").fetchSemanticsNode().config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(out)
        return out.single().hasVisualOverflow
    }

    private fun icons() = rule.onAllNodesWithTag("title-icon", useUnmergedTree = true)

    /**
     * A day in a week titled "November–December", or "December–January" with the next year when 1 December is a Sunday:
     * either fits this width in two lines without the icon and is cut with it.
     */
    private fun longWeek(): LocalDate {
        val y = JerusalemTime.today().year
        val d = LocalDate.of(y, 12, 1)
        return if (JerusalemTime.weekOf(d).first().monthValue == 11) d else LocalDate.of(y, 12, 31)
    }

    /** A staff member's people menu: the calendar on show is Dana's. */
    private val people = PeopleMenu(listOf(PersonEntry("provider-p1", "Dana Levi", "Dana Levi", "trainer", false)), "provider-p1") {}

    /** The title's text with where it is cut or where a line ends inside a word, or null when it reads whole. */
    private fun brokenTitle(): String? {
        val out = mutableListOf<TextLayoutResult>()
        rule.onNodeWithTag("calendar-title").fetchSemanticsNode().config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(out)
        val layout = out.single()
        val text = layout.layoutInput.text.text
        if (layout.hasVisualOverflow) return "$text: cut"
        return (0 until layout.lineCount - 1).map { layout.getLineEnd(it) }
            .firstOrNull { end -> end in 1 until text.length && text[end - 1] !in " \u2013-\u200B" && text[end] != ' ' }
            ?.let { "$text: broken at $it" }
    }

    /**
     * The staff calendar's top row on a 360 dp phone (328 dp between the paddings): the side menu's button, Today and the
     * pill with its people button (S32). Every Month title of this year and every Week title from the 1st of each month.
     */
    private fun staffTitlesBroken(lang: Lang): List<String> {
        val y = JerusalemTime.today().year
        val shown = mutableStateOf(CalendarView.month to LocalDate.of(y, 1, 15))
        rule.setOmni(lang) {
            CompositionLocalProvider(LocalOpenMenu provides {}) {
                Box(Modifier.width(328.dp)) { CalendarTopBar(shown.value.first, shown.value.second, onView = {}, onToday = {}, people = people) }
            }
        }
        return (1..12).flatMap { m -> listOf(CalendarView.month to LocalDate.of(y, m, 15), CalendarView.week to LocalDate.of(y, m, 1)) }
            .mapNotNull { s ->
                shown.value = s
                rule.waitForIdle()
                brokenTitle()
            }
    }

    @Test fun `on a 360 dp phone the staff top row never breaks a word of an English title`() {
        assertEquals(emptyList<String>(), staffTitlesBroken(Lang.en))
    }

    @Test fun `on a 360 dp phone the staff top row never breaks a word of a Hebrew title`() {
        assertEquals(emptyList<String>(), staffTitlesBroken(Lang.he))
    }

    /** Every Month title and every Week title (from the 1st and the 15th of each month, and each year end) of 2026 and 2027 reads whole at 360 dp. */
    private fun titlesBroken(lang: Lang, threeButtons: Boolean): List<String> {
        val shown = mutableStateOf(CalendarView.month to LocalDate.of(2026, 1, 15))
        rule.setOmni(lang) {
            CompositionLocalProvider(LocalOpenMenu provides {}) {
                Box(Modifier.width(328.dp)) {
                    CalendarTopBar(shown.value.first, shown.value.second, onView = {}, onToday = {}, people = if (threeButtons) people else null, onSearch = {})
                }
            }
        }
        val days = listOf(2026, 2027).flatMap { y -> (1..12).flatMap { m -> listOf(LocalDate.of(y, m, 1), LocalDate.of(y, m, 15)) } } +
            listOf(LocalDate.of(2026, 12, 30), LocalDate.of(2027, 12, 31), LocalDate.of(2027, 1, 1))
        return days.flatMap { d -> listOf(CalendarView.month to d, CalendarView.week to d) }
            .mapNotNull { s ->
                shown.value = s
                rule.waitForIdle()
                brokenTitle()
            }
    }

    @Test fun `beside a two-button pill every 2026 and 2027 title reads whole at 360 dp in English`() {
        assertEquals(emptyList<String>(), titlesBroken(Lang.en, threeButtons = false))
    }

    @Test fun `beside a two-button pill every 2026 and 2027 title reads whole at 360 dp in Hebrew`() {
        assertEquals(emptyList<String>(), titlesBroken(Lang.he, threeButtons = false))
    }

    @Test fun `on the full-width line of the three-button layout every 2026 and 2027 title reads whole at 360 dp in English`() {
        assertEquals(emptyList<String>(), titlesBroken(Lang.en, threeButtons = true))
    }

    @Test fun `on the full-width line of the three-button layout every 2026 and 2027 title reads whole at 360 dp in Hebrew`() {
        assertEquals(emptyList<String>(), titlesBroken(Lang.he, threeButtons = true))
    }

    @Test fun `a long two-month title is shown whole and the icon gives way`() {
        show(CalendarView.week, longWeek(), Lang.en)
        rule.waitForIdle()
        assertFalse("the title is cut", titleIsCut())
        icons().assertCountEquals(0)
    }

    @Test fun `a long title never has the icon beside it, not even for its first frame`() {
        rule.mainClock.autoAdvance = false
        show(CalendarView.week, longWeek(), Lang.en)
        icons().assertCountEquals(0)
        assertFalse("the title is cut", titleIsCut())
    }

    @Test fun `a one-month title keeps the icon`() {
        show(CalendarView.month, LocalDate.of(JerusalemTime.today().year, 9, 15), Lang.en)
        rule.waitForIdle()
        assertFalse("the title is cut", titleIsCut())
        icons().assertCountEquals(1)
    }

    @Test fun `the icon comes back when the title gets short again`() {
        val selected = androidx.compose.runtime.mutableStateOf(longWeek())
        rule.setOmni(Lang.en) {
            Box(Modifier.width(288.dp)) { CalendarTopBar(CalendarView.week, selected.value, onView = {}, onToday = {}) }
        }
        rule.waitForIdle()
        icons().assertCountEquals(0)
        // Mid-May of this year: a week inside one month.
        selected.value = LocalDate.of(JerusalemTime.today().year, 5, 13)
        rule.waitForIdle()
        icons().assertCountEquals(1)
    }
}
