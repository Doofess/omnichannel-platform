package dev.omni.pilot.calendar

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.test.swipeUp
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.setOmni
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class PeriodPagerTest {
    @get:Rule val rule = createComposeRule()

    private val sunday = LocalDate.of(2026, 11, 1)
    private val shown = mutableListOf<LocalDate>()
    private var period by mutableStateOf(sunday)
    private var clicks = 0

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun show(unit: ChronoUnit, vertical: Boolean, lang: Lang = Lang.en, start: LocalDate = sunday, slow: Boolean = false) {
        period = start
        rule.setOmni(lang) {
            PeriodPager(
                period = period, unit = unit, vertical = vertical, prevLabel = "previous", nextLabel = "next",
                onShow = { shown += it; if (!slow) period = it }, testTag = "pg", modifier = Modifier.fillMaxSize(),
            ) { d ->
                Box(Modifier.fillMaxSize()) {
                    Text("page $d")
                    Box(Modifier.testTag("btn-$d").clickable { clicks++ }.fillMaxSize())
                }
            }
        }
        rule.waitUntil(5_000) { exists("pg-page-$start") }
    }

    @Test fun `in English a swipe left shows the next week and a swipe right the previous one`() {
        show(ChronoUnit.WEEKS, vertical = false)
        rule.onNodeWithTag("pg").performTouchInput { swipeLeft() }
        rule.waitUntil(5_000) { shown.isNotEmpty() }
        assertEquals(listOf(sunday.plusWeeks(1)), shown)
        rule.onNodeWithTag("pg").performTouchInput { swipeRight() }
        rule.waitUntil(5_000) { shown.size == 2 }
        assertEquals(sunday, shown[1])
    }

    @Test fun `in Hebrew a swipe right shows the next week`() {
        show(ChronoUnit.WEEKS, vertical = false, lang = Lang.he)
        rule.onNodeWithTag("pg").performTouchInput { swipeRight() }
        rule.waitUntil(5_000) { shown.isNotEmpty() }
        assertEquals(listOf(sunday.plusWeeks(1)), shown)
    }

    @Test fun `a day pager moves one day`() {
        show(ChronoUnit.DAYS, vertical = false, start = LocalDate.of(2026, 11, 4))
        rule.onNodeWithTag("pg").performTouchInput { swipeLeft() }
        rule.waitUntil(5_000) { shown.isNotEmpty() }
        assertEquals(listOf(LocalDate.of(2026, 11, 5)), shown)
    }

    @Test fun `vertically a swipe up shows the next month and a swipe down the previous one`() {
        show(ChronoUnit.MONTHS, vertical = true)
        rule.onNodeWithTag("pg").performTouchInput { swipeUp() }
        rule.waitUntil(5_000) { shown.isNotEmpty() }
        assertEquals(listOf(LocalDate.of(2026, 12, 1)), shown)
        rule.onNodeWithTag("pg").performTouchInput { swipeDown() }
        rule.waitUntil(5_000) { shown.size == 2 }
        assertEquals(sunday, shown[1])
    }

    @Test fun `two quick swipes end two periods on, not three`() {
        show(ChronoUnit.WEEKS, vertical = false)
        rule.onNodeWithTag("pg").performTouchInput { swipeLeft() }
        rule.onNodeWithTag("pg").performTouchInput { swipeLeft() }
        rule.waitUntil(5_000) { shown.lastOrNull() == sunday.plusWeeks(2) }
        rule.waitForIdle()
        assertEquals(sunday.plusWeeks(2), shown.last())
        assertTrue("never three on: $shown", shown.none { it >= sunday.plusWeeks(3) })
    }

    /** The page for [d] fills the pager's left edge (a page next to it may stay composed, clipped). */
    private fun onScreen(d: LocalDate): Boolean {
        val nodes = rule.onAllNodes(hasTestTag("pg-page-$d")).fetchSemanticsNodes()
        return nodes.any { kotlin.math.abs(it.boundsInRoot.left) < 2f && it.boundsInRoot.width > 100f }
    }

    @Test fun `a slow screen's late answers to two swipes do not pull the pager back`() {
        // The screen answers a swipe only after its queued work (the calendar's lock), so its answers trail the swipes.
        show(ChronoUnit.WEEKS, vertical = false, slow = true)
        rule.onNodeWithTag("pg").performTouchInput { swipeLeft() }
        rule.waitUntil(5_000) { shown.size == 1 }
        rule.onNodeWithTag("pg").performTouchInput { swipeLeft() }
        rule.waitUntil(5_000) { shown.size == 2 }
        assertEquals(listOf(sunday.plusWeeks(1), sunday.plusWeeks(2)), shown)
        rule.runOnIdle { period = sunday.plusWeeks(1) }
        rule.waitForIdle()
        assertTrue("the first answer pulled the pager back", onScreen(sunday.plusWeeks(2)))
        rule.runOnIdle { period = sunday.plusWeeks(2) }
        rule.waitForIdle()
        assertTrue(onScreen(sunday.plusWeeks(2)))
        assertEquals(2, shown.size)
    }

    @Test fun `a swipe there and back before the screen answers reports the way back, and an outside change still moves the pager`() {
        show(ChronoUnit.WEEKS, vertical = false, slow = true)
        rule.onNodeWithTag("pg").performTouchInput { swipeLeft() }
        rule.waitUntil(5_000) { shown.size == 1 }
        rule.onNodeWithTag("pg").performTouchInput { swipeRight() }
        rule.waitUntil(5_000) { shown.size == 2 }
        // The screen will apply both in order, so it must hear the way back too.
        assertEquals(listOf(sunday.plusWeeks(1), sunday), shown)
        // Its answers came in one frame: the period never visibly changed. Today then moves it far away.
        val far = sunday.plusWeeks(3)
        rule.runOnIdle { period = far }
        rule.waitUntil(5_000) { onScreen(far) }
    }

    @Test fun `an outside change that overtakes a swipe's answer in the same frame still moves the pager`() {
        show(ChronoUnit.WEEKS, vertical = false, slow = true)
        rule.onNodeWithTag("pg").performTouchInput { swipeLeft() }
        rule.waitUntil(5_000) { shown.size == 1 }
        // The screen applied the swipe and then Today within one frame: the pager never sees the swiped-to week as the period.
        val far = sunday.plusWeeks(3)
        rule.runOnIdle { period = far }
        rule.waitUntil(5_000) { onScreen(far) }
        // Nothing is left waiting: the next swipe is reported from where the pager now is.
        rule.onNodeWithTag("pg").performTouchInput { swipeLeft() }
        rule.waitUntil(5_000) { shown.size == 2 }
        assertEquals(far.plusWeeks(1), shown.last())
    }

    /** A finger goes down and drags [dx] px, well under half a page, then rests so that lifting it flings nothing. */
    private fun dragAndHold(dx: Float) {
        rule.onNodeWithTag("pg").performTouchInput {
            down(center)
            repeat(4) { moveBy(Offset(dx / 4, 0f)) }
            advanceEventTime(400)
            move()
        }
    }

    @Test fun `an outside change during a drag that does not turn the page is shown when the finger lifts`() {
        show(ChronoUnit.WEEKS, vertical = false)
        val far = sunday.plusWeeks(3)
        dragAndHold(-60f)
        // Today (or the strip, or a late answer) moves the period while the finger is down.
        rule.runOnIdle { period = far }
        rule.waitForIdle()
        assertTrue("the pager jumped under the finger", !onScreen(far))
        rule.onNodeWithTag("pg").performTouchInput { up() }
        rule.waitUntil(5_000) { onScreen(far) }
        rule.waitForIdle()
        assertTrue("no onShow for an outside change: $shown", shown.isEmpty())
        // Nothing is left waiting: the next swipe is reported from the new period.
        rule.onNodeWithTag("pg").performTouchInput { swipeLeft() }
        rule.waitUntil(5_000) { shown.size == 1 }
        assertEquals(far.plusWeeks(1), shown.last())
    }

    @Test fun `an outside change during a drag that turns the page gives way to the swipe`() {
        show(ChronoUnit.WEEKS, vertical = false)
        val far = sunday.plusWeeks(3)
        dragAndHold(-300f)
        rule.runOnIdle { period = far }
        rule.waitForIdle()
        rule.onNodeWithTag("pg").performTouchInput { up() }
        // The finger turned the page after the outside change, so the swipe is the newer wish: the screen hears it.
        rule.waitUntil(5_000) { shown.isNotEmpty() }
        rule.waitForIdle()
        assertEquals(listOf(sunday.plusWeeks(1)), shown)
        assertTrue(onScreen(sunday.plusWeeks(1)))
    }

    @Test fun `an outside change during a drag that the screen takes back is not shown when the finger lifts`() {
        show(ChronoUnit.WEEKS, vertical = false)
        dragAndHold(-60f)
        rule.runOnIdle { period = sunday.plusWeeks(3) }
        rule.waitForIdle()
        rule.runOnIdle { period = sunday }
        rule.waitForIdle()
        rule.onNodeWithTag("pg").performTouchInput { up() }
        rule.waitForIdle()
        assertTrue(onScreen(sunday))
        assertTrue(shown.isEmpty())
    }

    @Test fun `the two custom actions carry the labels and move the period`() {
        show(ChronoUnit.WEEKS, vertical = false)
        val actions = rule.onNodeWithTag("pg").fetchSemanticsNode().config[SemanticsActions.CustomActions]
        assertEquals(listOf("previous", "next"), actions.map { it.label })
        rule.runOnIdle { actions.first { it.label == "next" }.action() }
        assertEquals(listOf(sunday.plusWeeks(1)), shown)
        rule.runOnIdle { actions.first { it.label == "previous" }.action() }
        assertEquals(listOf(sunday.plusWeeks(1), sunday), shown)
    }

    @Test fun `a period changed from outside shows its page without calling onShow`() {
        show(ChronoUnit.WEEKS, vertical = false)
        val far = LocalDate.of(2026, 12, 6)
        rule.runOnIdle { period = far }
        rule.waitUntil(5_000) { exists("pg-page-$far") }
        rule.waitForIdle()
        assertTrue("no onShow for an outside change: $shown", shown.isEmpty())
        assertTrue(!exists("pg-page-$sunday"))
    }

    @Test fun `a tap on a button inside the page reaches it and calls no onShow`() {
        show(ChronoUnit.WEEKS, vertical = false)
        rule.onNodeWithTag("btn-$sunday").performClick()
        rule.waitForIdle()
        assertEquals(1, clicks)
        assertTrue(shown.isEmpty())
    }

    @Test fun `carryInto keeps a day, a weekday and a day of the month`() {
        val jan31 = LocalDate.of(2026, 1, 31)
        assertEquals(LocalDate.of(2026, 2, 28), carryInto(jan31, LocalDate.of(2026, 2, 1), ChronoUnit.MONTHS))
        val wednesday = LocalDate.of(2026, 11, 4)
        assertEquals(LocalDate.of(2026, 11, 11), carryInto(wednesday, LocalDate.of(2026, 11, 8), ChronoUnit.WEEKS))
        assertEquals(wednesday, carryInto(LocalDate.of(2026, 1, 1), wednesday, ChronoUnit.DAYS))
    }

    @Test fun `periodStart gives the day, the Sunday and the first`() {
        val wednesday = LocalDate.of(2026, 11, 4)
        assertEquals(wednesday, periodStart(wednesday, ChronoUnit.DAYS))
        assertEquals(LocalDate.of(2026, 11, 1), periodStart(wednesday, ChronoUnit.WEEKS))
        assertEquals(LocalDate.of(2026, 11, 1), periodStart(LocalDate.of(2026, 11, 18), ChronoUnit.MONTHS))
    }
}
