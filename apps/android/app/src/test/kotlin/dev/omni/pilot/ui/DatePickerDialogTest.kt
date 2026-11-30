package dev.omni.pilot.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.setOmni
import java.time.Instant
import java.time.LocalDate
import java.util.TimeZone
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
class DatePickerDialogTest {
    @get:Rule val rule = createComposeRule()
    private val originalZone = TimeZone.getDefault()

    @After fun restoreZone() = TimeZone.setDefault(originalZone)

    private val start = LocalDate.of(2026, 11, 10)
    private val min = LocalDate.of(2024, 12, 1)
    private val max = LocalDate.of(2026, 11, 26)

    private var chosen: LocalDate? = null
    private var dismissed = 0

    private fun show(lang: Lang = Lang.he, from: LocalDate = start, lo: LocalDate = min, hi: LocalDate = max) {
        rule.setOmni(lang) {
            OmniDatePickerDialog("title-text", from, lo, hi, onChoose = { chosen = it }, onDismiss = { dismissed++ })
        }
        rule.waitForIdle()
    }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    // The day buttons' text is "<weekday>, <day> <month> <year>" in the app's language (Hebrew by default here).
    private fun dayHe(day: Int, month: String, year: Int) = hasText(", $day $month $year", substring = true)

    // ---- Review Focus 3: the value is UTC midnight, the day shown is the day chosen ----

    private fun chooseFifteenthIn(zone: String) {
        TimeZone.setDefault(TimeZone.getTimeZone(zone))
        show()
        rule.onNode(dayHe(15, "בנובמבר", 2026)).performClick()
        rule.onNodeWithTag("date-picker-choose").performClick()
        rule.waitForIdle()
        assertEquals("device zone $zone", LocalDate.of(2026, 11, 15), chosen)
    }

    @Test fun `the chosen day is the day shown, in a device zone west of UTC`() = chooseFifteenthIn("America/Los_Angeles")

    @Test fun `the chosen day is the day shown, in Asia Jerusalem`() = chooseFifteenthIn("Asia/Jerusalem")

    @Test fun `the chosen day is the day shown, in a device zone far east of UTC`() = chooseFifteenthIn("Pacific/Kiritimati")

    @Test fun `Choose with nothing else tapped answers with the day the window opened on`() {
        TimeZone.setDefault(TimeZone.getTimeZone("America/Los_Angeles"))
        show()
        rule.onNodeWithTag("date-picker-choose").performClick()
        rule.waitForIdle()
        assertEquals(start, chosen)
    }

    @Test fun `a day is its UTC midnight and back, whatever the device zone`() {
        for (zone in listOf("America/Los_Angeles", "Asia/Jerusalem", "Pacific/Kiritimati", "UTC")) {
            TimeZone.setDefault(TimeZone.getTimeZone(zone))
            val millis = dayToPickerMillis(start)
            assertEquals(zone, Instant.parse("2026-11-10T00:00:00Z").toEpochMilli(), millis)
            assertEquals(zone, start, pickerMillisToDay(millis))
            // The last instant of that UTC day is still that day, the first of the next is not.
            assertEquals(zone, start, pickerMillisToDay(millis + 86_399_999))
            assertEquals(zone, start.plusDays(1), pickerMillisToDay(millis + 86_400_000))
        }
    }

    // ---- the selectable range ----

    @Test fun `days outside min and max cannot be chosen, and both ends can`() {
        val rule = selectableBetween(min, max)
        assertTrue(rule.isSelectableDate(dayToPickerMillis(min)))
        assertTrue(rule.isSelectableDate(dayToPickerMillis(max)))
        assertTrue(!rule.isSelectableDate(dayToPickerMillis(min.minusDays(1))))
        assertTrue(!rule.isSelectableDate(dayToPickerMillis(max.plusDays(1))))
        assertTrue(rule.isSelectableYear(2024) && rule.isSelectableYear(2026))
        assertTrue(!rule.isSelectableYear(2023) && !rule.isSelectableYear(2027))
    }

    @Test fun `a day tapped while the window is open stays chosen when the caller's range moves`() {
        // The Sales To picker's max is today: at midnight it moves on while the window is open.
        TimeZone.setDefault(TimeZone.getTimeZone("Asia/Jerusalem"))
        var hi by mutableStateOf(max)
        rule.setOmni(Lang.he) {
            OmniDatePickerDialog("title-text", start, min, hi, onChoose = { chosen = it }, onDismiss = { dismissed++ })
        }
        rule.waitForIdle()
        rule.onNode(dayHe(15, "בנובמבר", 2026)).performClick()
        hi = max.plusDays(1)
        rule.waitForIdle()
        rule.onNodeWithTag("date-picker-choose").performClick()
        rule.waitForIdle()
        assertEquals(LocalDate.of(2026, 11, 15), chosen)
    }

    @Test fun `the window greys out the day after max and keeps max itself`() {
        show()
        rule.onNode(dayHe(26, "בנובמבר", 2026)).assertIsEnabled()
        rule.onNode(dayHe(27, "בנובמבר", 2026)).assertIsNotEnabled()
        // A disabled day does nothing: Choose still answers with the day the window opened on.
        rule.onNode(dayHe(27, "בנובמבר", 2026)).performClick()
        rule.onNodeWithTag("date-picker-choose").performClick()
        assertEquals(start, chosen)
    }

    // ---- Review Focus 4: the app's language, not the device's ----

    @Config(qualifiers = "en")
    @Test fun `the picker speaks the app's language, not the device's - Hebrew app on an English device`() {
        show(Lang.he)
        assertTrue(rule.onAllNodes(hasText("נובמבר 2026", substring = true)).fetchSemanticsNodes().isNotEmpty())
        assertEquals(0, rule.onAllNodesWithText("November", substring = true).fetchSemanticsNodes().size)
        // Material's own words (the month and year button's description, the month arrows) are Hebrew as well.
        // material3 1.5.0 words that button "<month year>, Activate to change the year" (1.4.0: "Switch to selecting a year").
        rule.onAllNodes(hasContentDescription("צריך להפעיל כדי לשנות את השנה", substring = true)).assertCountEquals(1)
        assertEquals(0, rule.onAllNodes(hasContentDescription("Activate to change the year", substring = true)).fetchSemanticsNodes().size)
        assertEquals(0, rule.onAllNodes(hasContentDescription("Sunday", substring = true)).fetchSemanticsNodes().size)
    }

    @Config(qualifiers = "he")
    @Test fun `the picker speaks the app's language, not the device's - English app on a Hebrew device`() {
        show(Lang.en)
        assertTrue(rule.onAllNodes(hasText("November 2026", substring = true)).fetchSemanticsNodes().isNotEmpty())
        assertEquals(0, rule.onAllNodesWithText("נובמבר", substring = true).fetchSemanticsNodes().size)
        rule.onAllNodes(hasContentDescription("Activate to change the year", substring = true)).assertCountEquals(1)
        assertEquals(0, rule.onAllNodes(hasContentDescription("יום ראשון", substring = true)).fetchSemanticsNodes().size)
    }

    private val hebrewWeek = listOf("יום ראשון", "יום שני", "יום שלישי", "יום רביעי", "יום חמישי", "יום שישי", "יום שבת")
    private val englishWeek = listOf("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")

    private fun weekdayLefts(names: List<String>) = names.map { rule.onNodeWithContentDescription(it).getUnclippedBoundsInRoot().left }

    @Test fun `the week starts on Sunday in Hebrew, at the start side on the right`() {
        show(Lang.he)
        val lefts = weekdayLefts(hebrewWeek)
        assertEquals("Sunday to Saturday run right to left: $lefts", lefts.sortedDescending(), lefts)
        // 1 November 2026 is a Sunday: its day sits in Sunday's column.
        assertEquals(lefts.first(), rule.onNode(dayHe(1, "בנובמבר", 2026)).getUnclippedBoundsInRoot().left)
    }

    @Test fun `the week starts on Sunday in English, at the start side on the left`() {
        show(Lang.en)
        val lefts = weekdayLefts(englishWeek)
        assertEquals("Sunday to Saturday run left to right: $lefts", lefts.sorted(), lefts)
        assertEquals(lefts.first(), rule.onNode(hasText(", 1 November 2026", substring = true)).getUnclippedBoundsInRoot().left)
    }

    // ---- the window ----

    @Test fun `the window carries the given title and Cancel closes without choosing`() {
        show()
        rule.onNode(hasText("title-text") and hasAnyAncestor(hasTestTag("date-picker"))).assertExists()
        rule.onNodeWithTag("date-picker-cancel").performClick()
        rule.waitForIdle()
        assertEquals(1, dismissed)
        assertNull(chosen)
    }

    @Test fun `the picker opens on the month of the start day, and a start outside the range opens on the nearest allowed day`() {
        show(from = LocalDate.of(2030, 1, 5))
        rule.onNodeWithTag("date-picker-choose").performClick()
        rule.waitForIdle()
        assertEquals(max, chosen)
    }

    // ---- fitting a phone ----

    // Pixels, not dp: inside the picker the density is scaled down, and a node's dp bounds would be read in that scaled dp.
    private fun px(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot

    @Config(qualifiers = "w360dp-h800dp")
    @Test fun `all seven weekday columns fit a 360 dp phone's window`() {
        show(Lang.he)
        val calendar = px("date-picker-calendar")
        val panel = px("date-picker")
        assertTrue("the calendar stays inside the window: $calendar in $panel", calendar.left >= panel.left && calendar.right <= panel.right)
        for (name in hebrewWeek) {
            val b = rule.onNodeWithContentDescription(name).fetchSemanticsNode().boundsInRoot
            assertTrue("$name has room: $b in $calendar", b.width > 30f && b.left >= calendar.left && b.right <= calendar.right)
        }
        // The last day of the first row (Saturday 7 November) is whole and inside the calendar.
        val sat = rule.onNode(dayHe(7, "בנובמבר", 2026)).fetchSemanticsNode().boundsInRoot
        assertTrue("$sat in $calendar", sat.left >= calendar.left && sat.right <= calendar.right && sat.width > 30f)
        assertTrue(exists("date-picker-choose") && exists("date-picker-cancel"))
    }

    @Config(qualifiers = "w600dp-h800dp")
    @Test fun `a wide window keeps the days at their full 48 dp`() {
        show(Lang.he)
        val b = rule.onNode(dayHe(7, "בנובמבר", 2026)).getUnclippedBoundsInRoot()
        assertEquals(48.dp, b.right - b.left)
    }
}
