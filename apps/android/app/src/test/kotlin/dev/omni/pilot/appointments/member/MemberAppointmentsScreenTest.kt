package dev.omni.pilot.appointments.member

import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.CalendarView
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.shell.Prefs
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import java.io.File
import java.time.DayOfWeek
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class MemberAppointmentsScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val file = File(System.getProperty("java.io.tmpdir"), "member-${UUID.randomUUID()}.preferences_pb")
    private val prefs = Prefs(PreferenceDataStoreFactory.create(scope = scope) { file })

    @After fun tearDown() {
        scope.cancel()
        file.delete()
    }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun show(trainer: Boolean = true, whatsapp: String? = null, opened: MutableList<String> = mutableListOf()) {
        fake.on("GET", "/branches/b1/appointments", page(listOf(MemberFixtures.appointment("a1"))))
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberFixtures.member(trainer = trainer)))
        fake.on("GET", "/public/branches/b1", Answer.ok(MemberFixtures.branch(whatsapp)))
        val vm = MemberAppointmentsViewModel(fake.api, MemberFixtures.acting(fake))
        rule.setOmni { MemberAppointmentsScreen(vm, prefs, onOpen = { opened += it }, onBookSelf = { opened += "book-self" }) }
    }

    @Test fun `members start on the list with workouts left and the book button`() {
        val opened = mutableListOf<String>()
        show(opened = opened)
        rule.waitUntil(5_000) { exists("appt-row-a1") && exists("book-self") }
        rule.onNodeWithTag("workouts-left").assertTextEquals(hebrew(K.APPOINTMENTS_WORKOUTS_LEFT, "n" to 5))
        rule.onNodeWithTag("appt-row-a1").performClick()
        rule.onNodeWithTag("book-self").performClick()
        assertEquals(listOf("a1", "book-self"), opened)
    }

    @Test fun `without a trainer the note shows and the message button only for an https link`() {
        show(trainer = false, whatsapp = "https://wa.me/972501234567")
        rule.waitUntil(5_000) { exists("no-trainer") && exists("message-branch") }
        assertTrue(!exists("book-self"))
    }

    @Test fun `without a trainer and a link that is not https there is no message button`() {
        show(trainer = false, whatsapp = "http://wa.me/1")
        rule.waitUntil(5_000) { exists("no-trainer") }
        rule.waitForIdle()
        assertTrue(!exists("message-branch"))
    }

    @Test fun `picking Week shows the week and remembers the choice`() {
        show()
        rule.waitUntil(5_000) { exists("appt-row-a1") }
        rule.onNodeWithTag("calendar-view-week").performClick()
        rule.waitUntil(5_000) { exists("week-grid") }
        rule.waitUntil(5_000) { runBlocking { prefs.calendarView(ActingRole.member).first() } == CalendarView.week }
        // A member's week asks for confirmed appointments in range, never for free time.
        assertTrue(fake.requestsTo("GET", "/branches/b1/availability").isEmpty())
        assertTrue(fake.requestsTo("GET", "/branches/b1/appointments").any { it.query.contains("status=confirmed") })
    }

    @Test fun `the week and month show no count line`() {
        // One appointment today, so the week's block and the month's dot say the period's appointments have been read.
        val today = JerusalemTime.today()
        val at = ZonedDateTime.of(today, LocalTime.of(10, 0), ZoneId.of("Asia/Jerusalem")).toInstant()
        val row = MemberFixtures.appointment("a2", startsAt = at.toString(), endsAt = at.plusSeconds(3600).toString())
        fake.on("GET", "/branches/b1/appointments") { _ -> page(listOf(row)) }
        show()
        rule.waitUntil(5_000) { exists("appt-row-a2") }
        rule.onNodeWithTag("calendar-view-week").performClick()
        rule.waitUntil(5_000) { exists("week-grid") && exists("appt-block-a2") }
        rule.waitForIdle()
        assertTrue("no count line in the week", !exists("view-count"))
        assertTrue(rule.onAllNodesWithText(hebrew(K.CALENDAR_COUNT_ONE)).fetchSemanticsNodes().isEmpty())
        rule.onNodeWithTag("calendar-view-month").performClick()
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("month-dot-$today"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        rule.waitForIdle()
        assertTrue("no count line in the month", !exists("view-count"))
        assertTrue(rule.onAllNodesWithText(hebrew(K.CALENDAR_COUNT_ONE)).fetchSemanticsNodes().isEmpty())
    }

    @Test fun `an empty day says nothing under the week strip`() {
        // One appointment today: its block says the week has been read; then another day of the same week has none.
        val today = JerusalemTime.today()
        val other = if (today.dayOfWeek == DayOfWeek.SATURDAY) today.minusDays(1) else today.plusDays(1)
        val at = ZonedDateTime.of(today, LocalTime.of(10, 0), ZoneId.of("Asia/Jerusalem")).toInstant()
        val row = MemberFixtures.appointment("a2", startsAt = at.toString(), endsAt = at.plusSeconds(3600).toString())
        fake.on("GET", "/branches/b1/appointments") { _ -> page(listOf(row)) }
        show()
        rule.waitUntil(5_000) { exists("appt-row-a2") }
        rule.onNodeWithTag("calendar-view-day").performClick()
        rule.waitUntil(5_000) { exists("appt-block-a2") }
        rule.onNodeWithTag("strip-day-$other").performClick()
        rule.waitUntil(5_000) { !exists("appt-block-a2") }
        rule.waitForIdle()
        assertTrue("no empty-day line", !exists("day-empty"))
        assertTrue(rule.onAllNodesWithText(hebrew(K.CALENDAR_EMPTY_DAY)).fetchSemanticsNodes().isEmpty())
    }
}
