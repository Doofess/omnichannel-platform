package dev.omni.pilot.calendar

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.ui.Modifier
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertContentDescriptionContains
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.foundation.layout.width
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.Tour
import dev.omni.pilot.appointments.staff.ToursFixtures
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.AppointmentFixtures.appointment
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h900dp")
class MonthGridTest {
    @get:Rule val rule = createComposeRule()

    private val selected = LocalDate.of(2026, 10, 14)

    private fun at(day: String, utcHour: Int, minute: Int = 0) = "${day}T%02d:%02d:00.000Z".format(utcHour, minute)
    private fun appt(id: String, day: String, utcHour: Int, status: String = "confirmed", member: String = "Dana", partnerMemberId: String? = null, first: String? = member.substringBefore(' ').ifEmpty { null }) =
        appointment(id, startsAt = at(day, utcHour), endsAt = at(day, utcHour + 1), status = status, member = member, memberFirst = first, partnerMemberId = partnerMemberId)
    private fun tour(id: String, day: String, utcHour: Int, guest: Pair<String, String>? = "Guy" to "+972501112222"): Tour =
        OmniJson.json.decodeFromString(Tour.serializer(), ToursFixtures.tour(id = id, startsAt = at(day, utcHour), endsAt = at(day, utcHour, 10), guest = guest))

    private fun chips() = rule.onAllNodes(
        SemanticsMatcher("a month chip") { n -> n.config.getOrNull(SemanticsProperties.TestTag)?.startsWith("month-chip-") == true },
        useUnmergedTree = true,
    )

    private fun chipText(id: String, text: String) =
        rule.onNode(hasTestTag("month-chip-$id") and hasAnyDescendant(hasText(text, substring = true)), useUnmergedTree = true).assertExists()

    private fun show(
        appts: List<Appointment> = emptyList(),
        tours: List<Tour> = emptyList(),
        height: Int? = null,
        year: Int = 2026,
        month: Int = 10,
        onDay: (LocalDate) -> Unit = {},
        label: MonthLabel = MonthLabel.Time,
        endReserve: DpSize = DpSize.Zero,
    ) {
        rule.setOmni {
            if (height == null) {
                MonthGrid(year, month, appts, selected, onDay = onDay, tours = tours, label = label, endReserve = endReserve)
            } else {
                Box(Modifier.height(height.dp)) {
                    MonthGrid(year, month, appts, selected, onDay = onDay, modifier = Modifier.fillMaxSize(), tours = tours, label = label, endReserve = endReserve)
                }
            }
        }
    }

    @Test fun `October 2026 shows five weeks starting Sunday 27 September`() {
        show()
        for (w in 0..4) rule.onNodeWithTag("month-week-$w").assertExists()
        rule.onNodeWithTag("month-week-5").assertDoesNotExist()
        rule.onNodeWithTag("month-day-2026-09-27").assertExists()
        rule.onNodeWithTag("month-day-2026-10-31").assertExists()
        rule.onNodeWithTag("month-day-2026-11-01").assertDoesNotExist()
    }

    @Test fun `tapping a day calls onDay with that date`() {
        var tapped: LocalDate? = null
        show(onDay = { tapped = it })
        rule.onNodeWithTag("month-day-2026-10-21").performClick()
        assertEquals(LocalDate.of(2026, 10, 21), tapped)
    }

    @Test fun `a day of the neighbouring month cannot be tapped`() {
        var tapped: LocalDate? = null
        show(onDay = { tapped = it })
        rule.onNodeWithTag("month-day-2026-09-28").assertIsNotEnabled()
        assertNull(tapped)
    }

    @Test fun `a day with two appointments shows two chips in start order and keeps its count description`() {
        // 05:00Z is 08:00 and 07:00Z is 10:00 in Jerusalem (summer time on 14 October); the later one is listed first.
        show(listOf(appt("late", "2026-10-14", 7), appt("early", "2026-10-14", 5), appt("one", "2026-10-15", 7)))
        chips().assertCountEquals(3)
        chipText("early", "08:00")
        chipText("late", "10:00")
        val early = rule.onNodeWithTag("month-chip-early", useUnmergedTree = true).getBoundsInRoot()
        val late = rule.onNodeWithTag("month-chip-late", useUnmergedTree = true).getBoundsInRoot()
        assertTrue(early.top < late.top)
        rule.onNodeWithTag("month-day-2026-10-14").assertContentDescriptionContains(hebrew(K.CALENDAR_COUNT, "n" to 2), substring = true)
        rule.onNodeWithTag("month-day-2026-10-15").assertContentDescriptionContains(hebrew(K.CALENDAR_COUNT_ONE), substring = true)
        rule.onNodeWithTag("month-dot-2026-10-14", useUnmergedTree = true).assertDoesNotExist()
    }

    @Test fun `a day cell is one screen-reader stop, its chips and +N line are not nodes of their own`() {
        val items = (1..10).map { appt("a$it", "2026-10-14", 4 + it % 10) }
        show(items, height = 28 + 5 * 80)
        rule.onNodeWithTag("month-more-2026-10-14", useUnmergedTree = true).assertExists()
        rule.onNodeWithTag("month-day-2026-10-14").assertExists()
        // In the merged tree (what a screen reader walks) the chips fold into their day.
        rule.onAllNodes(SemanticsMatcher("a month chip") { n -> n.config.getOrNull(SemanticsProperties.TestTag)?.startsWith("month-chip-") == true })
            .assertCountEquals(0)
        rule.onNodeWithTag("month-more-2026-10-14").assertDoesNotExist()
    }

    @Test fun `a day without items has no chips`() {
        show(listOf(appt("a", "2026-10-14", 7)))
        chips().assertCountEquals(1)
        rule.onNodeWithTag("month-more-2026-10-16", useUnmergedTree = true).assertDoesNotExist()
    }

    @Test fun `a tour chip shows its time and no diamond`() {
        show(tours = listOf(tour("t9", "2026-10-14", 8)))
        chipText("t9", "11:00")
        rule.onNode(hasTestTag("month-chip-t9") and hasAnyDescendant(hasText("◆", substring = true)), useUnmergedTree = true).assertDoesNotExist()
        rule.onNodeWithTag("month-day-2026-10-14").assertContentDescriptionContains(hebrew(K.CALENDAR_COUNT_ONE), substring = true)
    }

    @Test fun `a cancelled appointment still has its chip`() {
        show(listOf(appt("x", "2026-10-14", 7, status = "cancelled")))
        chipText("x", "10:00")
    }

    @Test fun `ten items in 80 dp rows show fewer chips and a +N line that adds up to ten`() {
        val items = (1..10).map { appt("a$it", "2026-10-14", 4 + it % 10) }
        show(items, height = 28 + 5 * 80)
        val shown = chips().fetchSemanticsNodes().size
        assertTrue("fewer than ten chips, was $shown", shown in 1..9)
        val more = rule.onNode(hasText("+", substring = true) and hasAnyAncestor(hasTestTag("month-more-2026-10-14")), useUnmergedTree = true)
        val text = more.fetchSemanticsNode().config.getOrNull(SemanticsProperties.Text)!!.joinToString("") { it.text }
        assertEquals(10, text.trim().removePrefix("+").toInt() + shown)
    }

    @Test fun `a day with few items shows no more line`() {
        show(listOf(appt("a", "2026-10-14", 7)), height = 28 + 5 * 80)
        rule.onNodeWithTag("month-more-2026-10-14", useUnmergedTree = true).assertDoesNotExist()
    }

    @Test fun `in a 600 dp box the five weeks share the height`() {
        show(height = 600)
        for (w in 0..4) assertEquals((600 - 28) / 5f, rule.onNodeWithTag("month-week-$w").getBoundsInRoot().let { it.bottom.value - it.top.value }, 0.6f)
    }

    @Test fun `in a 200 dp box each week is 64 dp and the last week still exists`() {
        show(height = 200)
        for (w in 0..1) assertEquals(64f, rule.onNodeWithTag("month-week-$w").getBoundsInRoot().let { it.bottom.value - it.top.value }, 0.6f)
        rule.onNodeWithTag("month-week-4").assertExists()
    }

    @Test fun `today's number carries month-today in the current month`() {
        val today = JerusalemTime.today()
        show(year = today.year, month = today.monthValue)
        rule.onNodeWithTag("month-today", useUnmergedTree = true).assertExists()
    }

    @Test fun `a month without today has no month-today`() {
        val other = JerusalemTime.today().plusMonths(2)
        show(year = other.year, month = other.monthValue)
        rule.onNodeWithTag("month-today", useUnmergedTree = true).assertDoesNotExist()
    }

    @Test fun `an appointment on a neighbouring month's day gets no chip`() {
        show(listOf(appt("n", "2026-09-28", 7)))
        rule.onNodeWithTag("month-chip-n", useUnmergedTree = true).assertDoesNotExist()
    }

    // ---- D423

    @Test fun `the weekday letters are a row of the grid with cells as wide as the day cells`() {
        show()
        for (i in 0..6) rule.onNodeWithTag("month-weekday-$i", useUnmergedTree = true).assertExists()
        val letter = rule.onNodeWithTag("month-weekday-0", useUnmergedTree = true).getBoundsInRoot()
        val cell = rule.onNodeWithTag("month-day-2026-09-27").getBoundsInRoot()
        assertEquals(cell.width.value, letter.width.value, 0.5f)
        assertEquals(28f, letter.height.value, 0.5f)
        assertEquals("the same column", cell.left.value, letter.left.value, 0.5f)
        assertTrue("the letters sit above the first week", letter.bottom <= cell.top + 0.5.dp)
    }

    @Test fun `the 1st of the month and of the neighbouring month read with their short month name`() {
        show(year = 2026, month = 9)
        rule.onNode(hasText("1 בספט׳") and hasAnyAncestor(hasTestTag("month-day-2026-09-01")), useUnmergedTree = true).assertExists()
        rule.onNode(hasText("1 באוק׳") and hasAnyAncestor(hasTestTag("month-day-2026-10-01")), useUnmergedTree = true).assertExists()
        rule.onNode(hasText("2") and hasAnyAncestor(hasTestTag("month-day-2026-09-02")), useUnmergedTree = true).assertExists()
    }

    @Test fun `in English the 1st reads day and month`() {
        rule.setOmni(Lang.en) { MonthGrid(2026, 9, emptyList(), selected, onDay = {}) }
        rule.onNode(hasText("1 Oct") and hasAnyAncestor(hasTestTag("month-day-2026-10-01")), useUnmergedTree = true).assertExists()
    }

    @Test fun `a 1st that is today sits on a 24 dp accent pill`() {
        rule.setOmni { MonthDayNumber(LocalDate.of(2026, 11, 1), isToday = true, inMonth = true) }
        rule.onNode(hasTestTag("month-today") and hasAnyDescendant(hasText("1 בנוב׳")), useUnmergedTree = true).assertExists()
        assertEquals(24f, rule.onNodeWithTag("month-today", useUnmergedTree = true).getBoundsInRoot().height.value, 0.5f)
    }

    @Test fun `at twice the font size the day number's pill grows with the text`() {
        rule.setOmni {
            val d = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(d.density, fontScale = 2f)) {
                MonthDayNumber(LocalDate.of(2026, 11, 1), isToday = true, inMonth = true)
            }
        }
        val h = rule.onNodeWithTag("month-today", useUnmergedTree = true).getBoundsInRoot().height.value
        assertTrue("the pill is $h dp, it must grow past 24 with the text (sp scales nonlinearly at 2.0)", h >= 28f)
    }

    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    @Test fun `at twice the font size the weekday letters still fit their row`() {
        rule.setOmni {
            val d = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(d.density, fontScale = 2f)) {
                MonthGrid(2026, 10, emptyList(), LocalDate.of(2026, 10, 1), onDay = {}, modifier = Modifier.fillMaxSize())
            }
        }
        for (i in 0..6) {
            val results = mutableListOf<androidx.compose.ui.text.TextLayoutResult>()
            rule.onNode(
                androidx.compose.ui.test.hasAnyAncestor(hasTestTag("month-weekday-$i")) and
                    androidx.compose.ui.test.SemanticsMatcher.keyIsDefined(androidx.compose.ui.semantics.SemanticsActions.GetTextLayoutResult),
                useUnmergedTree = true,
            ).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.GetTextLayoutResult) { it(results) }
            // Height only: a centred one-letter text reports its paragraph as the whole cell wide.
            assertTrue("weekday $i is cut", !results.single().didOverflowHeight)
        }
    }

    // ---- D533: first names and the corner for the floating button

    private fun lineText(id: String) =
        rule.onNode(hasTestTag("month-chip-$id"), useUnmergedTree = true).fetchSemanticsNode().children
            .mapNotNull { it.config.getOrNull(SemanticsProperties.Text) }.flatten().joinToString("") { it.text }

    @Test fun `with first names an appointment reads the saved first name, not a cut`() {
        show(listOf(appt("a", "2026-10-14", 7, member = "אנה מריה כהן", first = "אנה מריה")), label = MonthLabel.FirstName)
        assertEquals("אנה מריה", lineText("a"))
    }

    @Test fun `with first names an appointment without a saved first name reads its start time`() {
        show(listOf(appt("a", "2026-10-14", 7, member = "Dana Levi", first = null)), label = MonthLabel.FirstName)
        assertEquals("10:00", lineText("a"))
    }

    @Test fun `with first names a couples session reads the first name and a plus`() {
        show(listOf(appt("a", "2026-10-14", 7, member = "Dana Levi", partnerMemberId = "m2")), label = MonthLabel.FirstName)
        assertEquals("Dana+", lineText("a"))
    }

    @Test fun `with first names a tour reads a diamond and the guest's first name`() {
        show(tours = listOf(tour("t", "2026-10-14", 8, guest = "Noa Cohen" to "+972501112222")), label = MonthLabel.FirstName)
        assertEquals("◆ Noa", lineText("t"))
    }

    @Test fun `with first names a no-break space ends a tour guest's first name, as in the Week view's tour block`() {
        show(tours = listOf(tour("t", "2026-10-14", 8, guest = "Noa\u00A0Cohen" to "+972501112222")), label = MonthLabel.FirstName)
        assertEquals("\u25C6 Noa", lineText("t"))
    }

    @Config(sdk = [35], qualifiers = "w360dp-h900dp")
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    @Test fun `a two-digit count beside the day number does not run into it on a 360 dp phone`() {
        show((1..12).map { appt("2026-10-31-$it", "2026-10-31", 6 + it) }, height = 28 + 5 * 100, endReserve = DpSize(72.dp, 72.dp))
        val count = rule.onNodeWithTag("month-more-2026-10-31", useUnmergedTree = true).getBoundsInRoot()
        val number = rule.onNode(
            androidx.compose.ui.test.hasText("31") and androidx.compose.ui.test.hasAnyAncestor(androidx.compose.ui.test.hasTestTag("month-day-2026-10-31")),
            useUnmergedTree = true,
        ).getBoundsInRoot()
        assertTrue("count $count, number $number", count.right <= number.left || count.left >= number.right)
    }

    @Config(sdk = [35], qualifiers = "w360dp-h900dp")
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    @Test fun `every 1st-of-month label fits its cell on a 360 dp phone`() {
        rule.setOmni(Lang.he) {
            androidx.compose.foundation.layout.Column {
                for (m in 1..12) {
                    androidx.compose.foundation.layout.Box(
                        Modifier.width(360.dp / 7).testTag("first-$m"),
                        contentAlignment = androidx.compose.ui.Alignment.Center,
                    ) { MonthDayNumber(LocalDate.of(2026, m, 1), isToday = true, inMonth = true) }
                }
            }
        }
        for (m in 1..12) {
            val results = mutableListOf<androidx.compose.ui.text.TextLayoutResult>()
            rule.onNode(
                androidx.compose.ui.test.hasAnyAncestor(androidx.compose.ui.test.hasTestTag("first-$m")) and
                    androidx.compose.ui.test.SemanticsMatcher.keyIsDefined(androidx.compose.ui.semantics.SemanticsActions.GetTextLayoutResult),
                useUnmergedTree = true,
            ).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.GetTextLayoutResult) { it(results) }
            assertTrue("month $m is cut", !results.single().hasVisualOverflow)
        }
    }

    @Test fun `with first names a tour whose guest was erased reads its start time`() {
        show(tours = listOf(tour("t", "2026-10-14", 8, guest = null)), label = MonthLabel.FirstName)
        assertEquals("11:00", lineText("t"))
    }

    @Test fun `with first names an item without a name reads its start time`() {
        show(listOf(appt("a", "2026-10-14", 7, member = "")), label = MonthLabel.FirstName)
        assertEquals("10:00", lineText("a"))
    }

    @Test fun `with first names a cancelled item keeps its strike-through`() {
        show(listOf(appt("a", "2026-10-14", 7, status = "cancelled", member = "Dana Levi")), label = MonthLabel.FirstName)
        val text = rule.onNode(hasTestTag("month-chip-a"), useUnmergedTree = true).fetchSemanticsNode().children
            .first { it.config.getOrNull(SemanticsProperties.Text) != null }
        val style = mutableListOf<androidx.compose.ui.text.TextLayoutResult>()
        text.config[androidx.compose.ui.semantics.SemanticsActions.GetTextLayoutResult].action?.invoke(style)
        assertTrue(style.first().layoutInput.style.textDecoration?.contains(androidx.compose.ui.text.style.TextDecoration.LineThrough) == true)
    }

    @Test fun `a long name is cut on one line`() {
        show(listOf(appt("a", "2026-10-14", 7, member = "Alexandrianopoulos Levi")), label = MonthLabel.FirstName)
        val text = rule.onNode(hasTestTag("month-chip-a"), useUnmergedTree = true).fetchSemanticsNode().children
            .first { it.config.getOrNull(SemanticsProperties.Text) != null }
        val results = mutableListOf<androidx.compose.ui.text.TextLayoutResult>()
        text.config[androidx.compose.ui.semantics.SemanticsActions.GetTextLayoutResult].action?.invoke(results)
        assertEquals(1, results.first().lineCount)
        assertTrue(results.first().hasVisualOverflow)
    }

    @Test fun `with times the line reads the start time as before`() {
        show(listOf(appt("a", "2026-10-14", 7, member = "Dana Levi")), label = MonthLabel.Time)
        assertEquals("10:00", lineText("a"))
    }

    @Test fun `the corner under the floating button shows plus-N sooner`() {
        // Five 100 dp weeks: three lines of 18 dp fit; under a 72 dp corner they do not.
        val items = { day: String -> (1..3).map { appt("$day-$it", day, 4 + it) } }
        show(items("2026-10-25") + items("2026-10-31"), height = 28 + 5 * 100, endReserve = DpSize(72.dp, 72.dp))
        rule.onNodeWithTag("month-more-2026-10-31", useUnmergedTree = true).assertExists()
        rule.onNodeWithTag("month-more-2026-10-25", useUnmergedTree = true).assertDoesNotExist()
    }

    // Real text measurement: the legacy graphics this class runs in measure "31" 2 dp wide.
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    @Test fun `the plus-N of the corner cell stays clear of the floating button, even when no line fits above it`() {
        // Five 100 dp weeks: the button spans 16 to 72 dp up from the grid's bottom and in from its end (the left in Hebrew),
        // which leaves the end cell of the last week no room for a line above it.
        show((1..3).map { appt("2026-10-31-$it", "2026-10-31", 4 + it) }, height = 28 + 5 * 100, endReserve = DpSize(72.dp, 72.dp))
        val grid = rule.onNodeWithTag("month-grid").getBoundsInRoot()
        val more = rule.onNodeWithTag("month-more-2026-10-31", useUnmergedTree = true).getBoundsInRoot()
        val clear = more.bottom <= grid.bottom - 72.dp || more.top >= grid.bottom - 16.dp ||
            more.left >= grid.left + 72.dp || more.right <= grid.left + 16.dp
        assertTrue("+N at $more, the button at ${grid.left + 16.dp}..${grid.left + 72.dp} x ${grid.bottom - 72.dp}..${grid.bottom - 16.dp}", clear)
        rule.onNodeWithText("+3", useUnmergedTree = true).assertExists()
    }
}
