package dev.omni.pilot.calendar

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.FreeWindow
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.AppointmentFixtures.appointment
import dev.omni.pilot.testing.AppointmentFixtures.free
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h2600dp")
class DayTimelineTest {
    @get:Rule val rule = createComposeRule()

    private val autumnDay = LocalDate.of(2026, 10, 25) // 25-hour day: clocks go back at 02:00
    private val nov2 = LocalDate.of(2026, 11, 2)

    @Test fun `an appointment at 09-00 on 2026-10-25 sits 3 hours below the top`() {
        val a = appointment("a1", startsAt = "2026-10-25T07:00:00Z", endsAt = "2026-10-25T08:00:00Z")
        rule.setOmni(Lang.en) {
            Box(Modifier.fillMaxSize()) { DayTimeline(autumnDay, listOf(a), emptyList(), onAppointment = {}, onFree = null, viewer = ActingRole.manager) }
        }
        val track = rule.onNodeWithTag("day-track").getBoundsInRoot()
        val block = rule.onNodeWithTag("appt-block-a1").getBoundsInRoot()
        assertEquals(432f, (block.top - track.top).value, 0.5f)
        assertEquals(144f, (block.bottom - block.top).value, 0.5f)
    }

    @Test fun `two overlapping blocks sit side by side`() {
        val a = appointment("a1", startsAt = "2026-11-02T07:00:00Z", endsAt = "2026-11-02T08:00:00Z")
        val b = appointment("a2", startsAt = "2026-11-02T07:30:00Z", endsAt = "2026-11-02T08:30:00Z")
        rule.setOmni(Lang.en) {
            Box(Modifier.fillMaxSize()) { DayTimeline(nov2, listOf(a, b), emptyList(), onAppointment = {}, onFree = null, viewer = ActingRole.manager) }
        }
        val first = rule.onNodeWithTag("appt-block-a1").getBoundsInRoot()
        val second = rule.onNodeWithTag("appt-block-a2").getBoundsInRoot()
        assertTrue("a2 starts where a1 ends: ${first.right} vs ${second.left}", second.left >= first.right - 0.5.dp)
        assertEquals("equal widths", (first.right - first.left).value, (second.right - second.left).value, 0.5f)
        assertTrue("each takes about half the track", (first.right - first.left) < 250.dp)
    }

    @Test fun `appointments before 06-00 are counted in hiddenBefore text`() {
        val early = appointment("e1", startsAt = "2026-11-02T03:00:00Z", endsAt = "2026-11-02T03:30:00Z") // 05:00 local
        rule.setOmni {
            Box(Modifier.fillMaxSize()) { DayTimeline(nov2, listOf(early), emptyList(), onAppointment = {}, onFree = null, viewer = ActingRole.manager) }
        }
        rule.onNodeWithText(hebrew(K.APPOINTMENTS_HIDDEN_BEFORE, "n" to 1)).assertExists()
        rule.onNodeWithTag("appt-block-e1").assertDoesNotExist()
    }

    @Test fun `appointments after 23-00 are counted in hiddenAfter text`() {
        val late = appointment("l1", startsAt = "2026-11-02T21:30:00Z", endsAt = "2026-11-02T22:00:00Z") // 23:30 local
        rule.setOmni {
            Box(Modifier.fillMaxSize()) { DayTimeline(nov2, listOf(late), emptyList(), onAppointment = {}, onFree = null, viewer = ActingRole.manager) }
        }
        rule.onNodeWithText(hebrew(K.APPOINTMENTS_HIDDEN_AFTER, "n" to 1)).assertExists()
    }

    @Test fun `the hidden lines keep the page margin now that the timeline runs edge to edge`() {
        val early = appointment("e1", startsAt = "2026-11-02T03:00:00Z", endsAt = "2026-11-02T03:30:00Z")
        val late = appointment("l1", startsAt = "2026-11-02T21:30:00Z", endsAt = "2026-11-02T22:00:00Z")
        rule.setOmni {
            Box(Modifier.fillMaxSize()) { DayTimeline(nov2, listOf(early, late), emptyList(), onAppointment = {}, onFree = null, viewer = ActingRole.manager) }
        }
        // Hebrew: each line starts at the right edge of the 400 dp screen.
        assertEquals(384f, rule.onNodeWithTag("hidden-before").getBoundsInRoot().right.value, 0.5f)
        assertEquals(384f, rule.onNodeWithTag("hidden-after").getBoundsInRoot().right.value, 0.5f)
    }

    @Test fun `tapping free time calls onFree`() {
        val window = free("2026-11-02T08:00:00Z", "2026-11-02T09:00:00Z")
        var tapped: FreeWindow? = null
        rule.setOmni(Lang.en) {
            Box(Modifier.fillMaxSize()) { DayTimeline(nov2, emptyList(), listOf(window), onAppointment = {}, onFree = { tapped = it }, viewer = ActingRole.manager) }
        }
        rule.onNodeWithTag("free-w1:0").performClick()
        assertEquals(window, tapped)
    }

    @Test fun `tapping an appointment calls onAppointment with its id`() {
        val a = appointment("a1")
        var opened: String? = null
        rule.setOmni(Lang.en) {
            Box(Modifier.fillMaxSize()) { DayTimeline(nov2, listOf(a), emptyList(), onAppointment = { opened = it }, onFree = null, viewer = ActingRole.manager) }
        }
        rule.onNodeWithTag("appt-block-a1").performClick()
        assertEquals("a1", opened)
    }
}
