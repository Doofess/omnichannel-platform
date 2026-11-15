package dev.omni.pilot.appointments.staff

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.staff.StaffFixtures.availabilityJson
import dev.omni.pilot.appointments.staff.StaffFixtures.freeJson
import dev.omni.pilot.appointments.staff.StaffFixtures.providerJson
import dev.omni.pilot.appointments.staff.StaffFixtures.typeJson
import dev.omni.pilot.shell.Prefs
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.Feedback
import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import dev.omni.pilot.appointments.CalendarView
import dev.omni.pilot.appointments.member.MemberFixtures.query
import dev.omni.pilot.calendar.JerusalemTime
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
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
class StaffCalendarScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val file = File(System.getProperty("java.io.tmpdir"), "staff-screen-${UUID.randomUUID()}.preferences_pb")
    private val prefs = Prefs(PreferenceDataStoreFactory.create(scope = scope) { file })
    private val monday = LocalDate.of(2026, 11, 2)

    @After fun tearDown() {
        scope.cancel()
        file.delete()
    }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private var density = 1f

    private class Booked(val day: LocalDate, val start: String?, val provider: String)

    private fun show(
        role: ActingRole,
        providerRows: List<String>,
        typeRows: List<String>,
        booked: MutableList<Booked>,
        day: LocalDate = monday,
        view: CalendarView? = null,
    ): StaffCalendarViewModel {
        fake.on("GET", "/branches/b1/providers", page(providerRows))
        fake.on("GET", "/branches/b1/appointment-types", page(typeRows))
        fake.on("GET", "/branches/b1/calendar", page(emptyList()))
        fake.on(
            "GET", "/branches/b1/availability",
            Answer.ok(
                availabilityJson(
                    // 09:00-11:00 Jerusalem time; the start before the window must not win, nor the later one inside it.
                    free = listOf(freeJson("2026-11-02T07:00:00Z", "2026-11-02T09:00:00Z")),
                    starts = listOf(
                        MemberFixtures.start("2026-11-02T06:00:00.000Z"),
                        MemberFixtures.start("2026-11-02T07:30:00.000Z"),
                        MemberFixtures.start("2026-11-02T08:00:00.000Z"),
                    ),
                ),
            ),
        )
        val vm = StaffCalendarViewModel(fake.api, ActingContext(fake.api, "b1", role, MemberFixtures.meStaff(role)), prefs)
        runBlocking {
            vm.start()
            vm.select(day)
            if (view != null) vm.setView(view)
        }
        rule.setOmni {
            density = LocalDensity.current.density
            StaffCalendarScreen(vm, onOpen = {}, onBook = { d, start, provider -> booked += Booked(d, start, provider) })
        }
        return vm
    }

    @Test fun `free time opens booking at its first offered start`() {
        val booked = mutableListOf<Booked>()
        show(ActingRole.manager, listOf(providerJson("s1", "trainer")), listOf(typeJson("t1", "trainer_session")), booked)
        rule.waitUntil(5_000) { exists("free-w1:0") }
        rule.onNodeWithTag("free-w1:0").performScrollTo().performClick()
        val b = booked.single()
        assertEquals(monday, b.day)
        assertEquals("s1", b.provider)
        assertEquals(Instant.parse("2026-11-02T07:30:00Z"), Instant.parse(b.start))
    }

    @Test fun `the plus button opens booking with the selected day and provider`() {
        val booked = mutableListOf<Booked>()
        show(ActingRole.manager, listOf(providerJson("s1", "trainer")), listOf(typeJson("t1", "trainer_session")), booked)
        rule.waitUntil(5_000) { exists("add-booking") }
        rule.onNodeWithTag("add-booking").performClick()
        val b = booked.single()
        assertEquals(monday, b.day)
        assertEquals("s1", b.provider)
        assertEquals(null, b.start)
    }

    @Test @Config(sdk = [35], qualifiers = "w400dp-h1400dp")
    fun `a tap on an empty spot in a manager's week books that day, that hour and the provider`() {
        val booked = mutableListOf<Booked>()
        val day = JerusalemTime.weekOf(JerusalemTime.today().plusDays(7))[3]
        show(ActingRole.manager, listOf(providerJson("s1", "trainer")), listOf(typeJson("t1", "trainer_session")), booked, day = day, view = CalendarView.week)
        rule.waitUntil(5_000) { exists("week-body-$day") }
        rule.onNodeWithTag("week-body-$day").performTouchInput { click(Offset(10f, 4.5f * 48f * density)) }
        val b = booked.single()
        assertEquals(day, b.day)
        assertEquals("s1", b.provider)
        assertEquals(day.atTime(10, 0).atZone(JerusalemTime.ZONE).toInstant(), Instant.parse(b.start))
    }

    @Test @Config(sdk = [35], qualifiers = "w400dp-h1400dp")
    fun `a tap on an empty spot books nothing for a receptionist without consultant meetings`() {
        val booked = mutableListOf<Booked>()
        val day = JerusalemTime.weekOf(JerusalemTime.today().plusDays(7))[3]
        show(ActingRole.receptionist, listOf(providerJson("c1", "consultant")), listOf(typeJson("t1", "trainer_session")), booked, day = day, view = CalendarView.week)
        rule.waitUntil(5_000) { exists("week-body-$day") }
        rule.onNodeWithTag("week-body-$day").performTouchInput { click(Offset(10f, 4.5f * 48f * density)) }
        rule.waitForIdle()
        assertTrue(!exists("add-booking"))
        assertTrue(booked.isEmpty())
    }

    @Test fun `the plus button stays above a success note`() {
        show(ActingRole.manager, listOf(providerJson("s1", "trainer")), listOf(typeJson("t1", "trainer_session")), mutableListOf())
        rule.waitUntil(5_000) { exists("add-booking") }
        rule.waitForIdle()
        val rest = rule.onNodeWithTag("add-booking").fetchSemanticsNode().boundsInRoot.bottom
        try {
            // The note is drawn over the bottom of the page and reports its height; the button clears it.
            rule.runOnUiThread { Feedback.setHeight(120) }
            rule.waitForIdle()
            val raised = rule.onNodeWithTag("add-booking").fetchSemanticsNode().boundsInRoot.bottom
            assertEquals(120f, rest - raised, 1f)
        } finally {
            rule.runOnUiThread { Feedback.setHeight(0) }
        }
    }

    @Test fun `the plus button is hidden for a receptionist without consultant meetings`() {
        val booked = mutableListOf<Booked>()
        val vm = show(ActingRole.receptionist, listOf(providerJson("c1", "consultant")), listOf(typeJson("t1", "trainer_session")), booked)
        rule.waitUntil(5_000) { exists("provider-c1") }
        assertEquals(listOf("t1"), vm.state.value.types.map { it.id })
        rule.waitForIdle()
        assertTrue(!exists("add-booking"))
        assertTrue("no consultant meeting type: no free time is asked for", fake.requestsTo("GET", "/branches/b1/availability").isEmpty())
    }

    @Test fun `opening a day from Month shows its appointments`() {
        fake.on("GET", "/branches/b1/providers", page(listOf(providerJson("s1", "trainer"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(typeJson("t1", "trainer_session"))))
        fake.on("GET", "/branches/b1/availability", Answer.ok(availabilityJson(emptyList(), emptyList())))
        val armed = AtomicBoolean(false)
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        fake.on("GET", "/branches/b1/calendar") { r ->
            val q = query(r.query)
            val days = java.time.Duration.between(Instant.parse(q.getValue("from")), Instant.parse(q.getValue("to"))).toDays()
            if (armed.get() && days <= 8) {
                // The day's read is late: the month grid has already left the screen by then.
                entered.countDown()
                release.await(10, TimeUnit.SECONDS)
            }
            page(listOf(MemberFixtures.appointment("a1")))
        }
        val vm = StaffCalendarViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meStaff(ActingRole.manager)), prefs)
        runBlocking {
            vm.start()
            vm.select(monday)
            vm.setView(CalendarView.month)
        }
        rule.setOmni { StaffCalendarScreen(vm, onOpen = {}, onBook = { _, _, _ -> }) }
        rule.waitUntil(5_000) { exists("month-day-$monday") }
        armed.set(true)
        rule.onNodeWithTag("month-day-$monday").performClick()
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        rule.waitForIdle()
        release.countDown()
        rule.waitUntil(5_000) { exists("appt-block-a1") }
    }

    /** D419: nothing between the stepper and the grid, neither a count nor an empty message. */
    private fun noCountLine() {
        rule.waitForIdle()
        assertTrue("no count line", !exists("view-count"))
        assertTrue("no count text", rule.onAllNodesWithText(hebrew(K.CALENDAR_COUNT_ONE)).fetchSemanticsNodes().isEmpty())
    }

    @Test fun `the week and month show no count line, with an appointment or without`() {
        fake.on("GET", "/branches/b1/providers", page(listOf(providerJson("s1", "trainer"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(typeJson("t1", "trainer_session"))))
        fake.on("GET", "/branches/b1/availability", Answer.ok(availabilityJson(emptyList(), emptyList())))
        val rows = AtomicReference(listOf(MemberFixtures.appointment("a1")))
        fake.on("GET", "/branches/b1/calendar") { _ -> page(rows.get()) }
        val vm = StaffCalendarViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meStaff(ActingRole.manager)), prefs)
        runBlocking {
            vm.start()
            vm.select(monday)
            vm.setView(CalendarView.week)
        }
        rule.setOmni { StaffCalendarScreen(vm, onOpen = {}, onBook = { _, _, _ -> }) }
        rule.waitUntil(5_000) { exists("week-grid") && exists("appt-block-a1") }
        noCountLine()
        runBlocking { vm.setView(CalendarView.month) }
        rule.waitUntil(5_000) { exists("month-grid") && rule.onAllNodes(hasTestTag("month-dot-$monday"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        noCountLine()
        rows.set(emptyList())
        runBlocking { vm.next() }
        rule.waitUntil(5_000) { exists("month-day-2026-12-01") }
        noCountLine()
    }
}
