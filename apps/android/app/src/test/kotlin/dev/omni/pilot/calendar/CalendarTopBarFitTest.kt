package dev.omni.pilot.calendar

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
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
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.setOmni
import java.time.LocalDate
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
