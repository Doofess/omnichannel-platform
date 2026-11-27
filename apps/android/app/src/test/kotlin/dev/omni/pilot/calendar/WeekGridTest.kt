package dev.omni.pilot.calendar

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.click
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.AppointmentFixtures.appointment
import dev.omni.pilot.testing.setOmni
import java.time.LocalDate
import java.time.LocalTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h2600dp")
class WeekGridTest {
    @get:Rule val rule = createComposeRule()

    // A week after this one: no hour of it has passed. And the week before: all of it has.
    private val ahead = JerusalemTime.weekOf(JerusalemTime.today().plusDays(7))
    private val behind = JerusalemTime.weekOf(JerusalemTime.today().minusDays(7))
    private var density = 1f

    private val spots = mutableListOf<Pair<LocalDate, LocalTime?>>()
    private val opened = mutableListOf<String>()

    private fun show(week: List<LocalDate>, withSpot: Boolean = true, appts: List<String> = emptyList()) {
        val rows = appts.map { id -> appointment(id, startsAt = instant(week[2], 12), endsAt = instant(week[2], 13)) }
        rule.setOmni(Lang.en) {
            density = LocalDensity.current.density
            Box(Modifier.fillMaxSize()) {
                WeekGrid(
                    week, rows, onDay = {}, onAppointment = { opened += it }, viewer = ActingRole.manager,
                    onSpot = if (withSpot) ({ d, t -> spots += d to t }) else null, spotLabel = if (withSpot) "Add appointment" else null,
                )
            }
        }
    }

    private fun instant(day: LocalDate, hour: Int) = day.atTime(hour, 0).atZone(JerusalemTime.ZONE).toInstant().toString()

    private fun tapAt(day: LocalDate, hours: Float) {
        rule.onNodeWithTag("week-body-$day").performTouchInput { click(Offset(10f, hours * GRID_HOUR_DP * density)) }
    }

    private fun actions(day: LocalDate) = rule.onNodeWithTag("week-body-$day").fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions)

    @Test fun `a day column is 17 hours of 144 dp`() {
        show(ahead)
        assertEquals(17 * 144f, rule.onNodeWithTag("week-body-${ahead[3]}").getBoundsInRoot().let { it.bottom.value - it.top.value }, 1f)
    }

    @Test fun `a tap at 10-30 in a day column calls onSpot with 10-00`() {
        show(ahead)
        tapAt(ahead[3], 4.5f)
        assertEquals(listOf(ahead[3] to LocalTime.of(10, 0)), spots)
    }

    @Test fun `a tap at the top calls onSpot with 06-00`() {
        show(ahead)
        tapAt(ahead[1], 0.1f)
        assertEquals(listOf(ahead[1] to LocalTime.of(6, 0)), spots)
    }

    @Test fun `a tap on an appointment block opens it and does not call onSpot`() {
        show(ahead, appts = listOf("a1"))
        rule.onNodeWithTag("appt-block-a1").performClick()
        assertEquals(listOf("a1"), opened)
        assertTrue(spots.isEmpty())
    }

    @Test fun `a tap in a past week calls nothing`() {
        show(behind)
        tapAt(behind[3], 4.5f)
        assertTrue(spots.isEmpty())
    }

    @Test fun `without onSpot a tap calls nothing and the column has no custom action`() {
        show(ahead, withSpot = false)
        tapAt(ahead[3], 4.5f)
        assertTrue(spots.isEmpty())
        assertNull(actions(ahead[3]))
    }

    @Test fun `with onSpot the column offers an action labelled spotLabel that calls onSpot without a time`() {
        show(ahead)
        val a = actions(ahead[3])!!.single()
        assertEquals("Add appointment", a.label)
        rule.runOnUiThread { a.action() }
        assertEquals(listOf(ahead[3] to null), spots)
    }

    @Test fun `a past day offers no custom action`() {
        show(behind)
        assertNull(actions(behind[3]))
    }

    private fun showHebrew(week: List<LocalDate>, rows: List<dev.omni.pilot.api.model.Appointment> = emptyList(), onDay: (LocalDate) -> Unit = {}) {
        rule.setOmni(Lang.he) {
            Box(Modifier.fillMaxSize()) { WeekGrid(week, rows, onDay = onDay, onAppointment = {}, viewer = ActingRole.manager) }
        }
    }

    private fun bounds(tag: String) = rule.onNodeWithTag(tag).getBoundsInRoot()

    @Test fun `each heading cell sits over its day column`() {
        showHebrew(ahead)
        for (d in ahead) {
            val head = bounds("week-col-$d")
            val body = bounds("week-body-$d")
            assertEquals("left of $d", body.left.value, head.left.value, 0.5f)
            assertEquals("right of $d", body.right.value, head.right.value, 0.5f)
        }
    }

    @Test fun `the corner cell covers the hour gutter and is as tall as the heading`() {
        showHebrew(ahead)
        val corner = bounds("week-corner")
        val gutter = bounds("week-hours")
        assertEquals(32f, corner.right.value - corner.left.value, 0.5f)
        assertEquals(gutter.left.value, corner.left.value, 0.5f)
        assertEquals(gutter.right.value, corner.right.value, 0.5f)
        val heights = ahead.map { d -> bounds("week-col-$d").let { it.bottom.value - it.top.value } }
        assertTrue("all heading cells are one height: $heights", heights.all { kotlin.math.abs(it - heights[0]) < 0.5f })
        assertTrue("at least 56 dp: ${heights[0]}", heights[0] >= 56f - 0.5f)
        assertEquals(heights[0], corner.bottom.value - corner.top.value, 0.5f)
    }

    @Test fun `the heading touches the grid`() {
        showHebrew(ahead)
        val viewport = bounds("week-scroll")
        for (d in ahead) assertEquals("bottom of $d", viewport.top.value, bounds("week-col-$d").bottom.value, 0.5f)
    }

    @Test fun `each day column starts where its heading cell ends, with no strip between them`() {
        showHebrew(ahead)
        for (d in ahead) assertEquals("top of $d", bounds("week-col-$d").bottom.value, bounds("week-body-$d").top.value, 0.5f)
        assertEquals(bounds("week-corner").bottom.value, bounds("week-hours").top.value, 0.5f)
    }

    @Test fun `the hidden-before line sits above the heading`() {
        val early = appointment("e1", startsAt = instant(ahead[2], 4), endsAt = instant(ahead[2], 5))
        showHebrew(ahead, listOf(early))
        assertTrue(bounds("week-hidden-before").bottom.value <= bounds("week-col-${ahead[2]}").top.value + 0.5f)
    }

    @Test fun `the hidden lines keep the page margin now that the grid runs edge to edge`() {
        val early = appointment("e1", startsAt = instant(ahead[2], 4), endsAt = instant(ahead[2], 5))
        val late = appointment("l1", startsAt = instant(ahead[2], 23), endsAt = instant(ahead[3], 0))
        showHebrew(ahead, listOf(early, late))
        // Hebrew: each line starts at the right edge of the 400 dp screen.
        assertEquals(384f, bounds("week-hidden-before").right.value, 0.5f)
        assertEquals(384f, bounds("week-hidden-after").right.value, 0.5f)
    }

    @Test fun `an hour label keeps its old 28 dp box, 4 dp in from the screen edge`() {
        show(ahead)
        val label = rule.onNode(
            androidx.compose.ui.test.hasText("07") and androidx.compose.ui.test.hasAnyAncestor(androidx.compose.ui.test.hasTestTag("week-hours")),
            useUnmergedTree = true,
        ).getBoundsInRoot()
        // English: the gutter is on the left, from 0 to 32 dp.
        assertEquals(4f, label.left.value, 0.5f)
        assertEquals(28f, label.right.value, 0.5f)
    }

    @Test fun `a heading cell still opens its day`() {
        val opened = mutableListOf<LocalDate>()
        showHebrew(ahead, onDay = { opened += it })
        rule.onNodeWithTag("week-col-${ahead[4]}").performClick()
        assertEquals(listOf(ahead[4]), opened)
    }
}
