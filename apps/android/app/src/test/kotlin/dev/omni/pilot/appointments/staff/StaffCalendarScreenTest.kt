package dev.omni.pilot.appointments.staff

import androidx.activity.OnBackPressedDispatcher
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.click
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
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
import dev.omni.pilot.calendar.GRID_HOUR_DP
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.calendar.TITLE_DASH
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

    /** On screen, not just composed: a neighbour page may stay composed beside the one on show, clipped to nothing. */
    private fun shown(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().any { it.boundsInRoot.width > 100f && it.boundsInRoot.height > 100f }

    private var density = 1f

    private class Booked(val day: LocalDate, val start: String?, val provider: String?)

    private fun show(
        role: ActingRole,
        providerRows: List<String>,
        typeRows: List<String>,
        booked: MutableList<Booked>,
        day: LocalDate = monday,
        view: CalendarView? = null,
        search: dev.omni.pilot.appointments.search.AppointmentSearchViewModel? = null,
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
            StaffCalendarScreen(vm, onOpen = {}, onBook = { d, start, provider -> booked += Booked(d, start, provider) }, search = search)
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

    @Test fun `the plus button opens a blank form`() {
        val booked = mutableListOf<Booked>()
        show(ActingRole.manager, listOf(providerJson("s1", "trainer")), listOf(typeJson("t1", "trainer_session")), booked)
        rule.waitUntil(5_000) { exists("add-booking") }
        rule.onNodeWithTag("add-booking").performClick()
        val b = booked.single()
        assertEquals(monday, b.day)
        assertEquals("the form opens with the day only: the type and staff are chosen in it", null, b.provider)
        assertEquals(null, b.start)
    }

    @Test fun `an empty time opens the form on that provider`() {
        val booked = mutableListOf<Booked>()
        show(ActingRole.manager, listOf(providerJson("s1", "trainer")), listOf(typeJson("t1", "trainer_session")), booked)
        rule.waitUntil(5_000) { exists("free-w1:0") }
        rule.onNodeWithTag("free-w1:0").performScrollTo().performClick()
        assertEquals("s1", booked.single().provider)
    }

    // 2600 dp tall: the 17 hours of 144 dp fit, so the tapped spot is on screen whatever the opening scroll would be.
    @Test @Config(sdk = [35], qualifiers = "w400dp-h2600dp")
    fun `a tap on an empty spot in a manager's week books that day, that hour and the provider`() {
        val booked = mutableListOf<Booked>()
        val day = JerusalemTime.weekOf(JerusalemTime.today().plusDays(7))[3]
        show(ActingRole.manager, listOf(providerJson("s1", "trainer")), listOf(typeJson("t1", "trainer_session")), booked, day = day, view = CalendarView.week)
        rule.waitUntil(5_000) { exists("week-body-$day") }
        rule.onNodeWithTag("week-body-$day").performTouchInput { click(Offset(10f, 4.5f * GRID_HOUR_DP * density)) }
        val b = booked.single()
        assertEquals(day, b.day)
        assertEquals("s1", b.provider)
        assertEquals(day.atTime(10, 0).atZone(JerusalemTime.ZONE).toInstant(), Instant.parse(b.start))
    }

    @Test @Config(sdk = [35], qualifiers = "w400dp-h2600dp")
    fun `a tap on an empty spot books nothing for a receptionist without consultant meetings`() {
        val booked = mutableListOf<Booked>()
        val day = JerusalemTime.weekOf(JerusalemTime.today().plusDays(7))[3]
        show(ActingRole.receptionist, listOf(providerJson("c1", "consultant")), listOf(typeJson("t1", "trainer_session")), booked, day = day, view = CalendarView.week)
        rule.waitUntil(5_000) { exists("week-body-$day") }
        rule.onNodeWithTag("week-body-$day").performTouchInput { click(Offset(10f, 4.5f * GRID_HOUR_DP * density)) }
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
        rule.waitUntil(5_000) { exists("calendar-people") }
        assertEquals(listOf("t1"), vm.state.value.types.map { it.id })
        rule.waitForIdle()
        assertTrue(!exists("add-booking"))
        assertTrue("no consultant meeting type: no free time is asked for", fake.requestsTo("GET", "/branches/b1/availability").isEmpty())
    }

    @Test fun `a receptionist's people menu shows and says the consultant role for a provider with both profiles`() {
        val both = """{"id":"b1x","display_name":"Both","provider_profiles":[{"id":"p-b1x-t","branch_id":"b1","kind":"trainer","enabled":true},{"id":"p-b1x-c","branch_id":"b1","kind":"consultant","enabled":true}]}"""
        show(ActingRole.receptionist, listOf(both), listOf(typeJson("t1", "consultant_meeting")), mutableListOf())
        rule.waitUntil(5_000) { exists("calendar-people") }
        rule.onNodeWithTag("calendar-people").performClick()
        rule.waitForIdle()
        rule.waitUntil(5_000) { exists("provider-b1x") }
        rule.onNode(hasTestTag("role-icon-consultant") and hasAnyAncestor(hasTestTag("provider-b1x")), useUnmergedTree = true).assertExists()
        rule.onAllNodes(hasTestTag("role-icon-trainer") and hasAnyAncestor(hasTestTag("provider-b1x")), useUnmergedTree = true).assertCountEquals(0)
        // The icon is not the only sign of the role: a screen reader hears it after the name.
        rule.onNodeWithTag("provider-b1x").assertContentDescriptionEquals("Both, " + hebrew("account.role.consultant"))
    }

    @Test fun `a trainer's calendar has no people icon and no name line`() {
        val vm = show(ActingRole.trainer, listOf(providerJson("s1", "trainer")), listOf(typeJson("t1", "trainer_session")), mutableListOf())
        rule.waitUntil(5_000) { vm.state.value.ready }
        rule.waitForIdle()
        assertTrue(vm.state.value.locked)
        assertTrue(!exists("calendar-people"))
        assertTrue(!exists("calendar-person"))
    }

    @Test fun `a manager picks a provider from the people menu and the calendar shows theirs, named under the title`() {
        val vm = show(
            ActingRole.manager,
            listOf(providerJson("s1", "trainer", "Noa"), providerJson("s2", "trainer", "Dana")),
            listOf(typeJson("t1", "trainer_session")),
            mutableListOf(),
        )
        rule.waitUntil(5_000) { exists("calendar-people") }
        rule.onNodeWithTag("calendar-people").performClick()
        rule.waitUntil(5_000) { exists("provider-s2") }
        rule.onNodeWithTag("provider-s2").performClick()
        rule.waitUntil(5_000) { vm.state.value.provider?.id == "s2" }
        rule.waitUntil(5_000) { exists("calendar-person") }
        rule.onNodeWithTag("calendar-person").assertTextEquals("Dana")
        assertTrue(!exists("provider-s2"))
    }

    @Test fun `Back with the people panel open closes it and keeps the provider`() {
        val vm = showCalendar(CalendarView.month)
        rule.waitUntil(5_000) { exists("calendar-people") }
        rule.onNodeWithTag("calendar-people").performClick()
        rule.waitUntil(5_000) { exists("provider-s1") }
        back()
        rule.waitUntil(5_000) { !exists("provider-s1") }
        assertEquals("s1", vm.state.value.provider?.id)
        assertEquals(CalendarView.month, vm.state.value.view)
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
        rule.waitUntil(5_000) { exists("month-grid") && rule.onAllNodes(hasTestTag("month-chip-a1"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        noCountLine()
        rows.set(emptyList())
        runBlocking { vm.select(monday.plusMonths(1)) }
        rule.waitUntil(5_000) { exists("month-day-2026-12-01") }
        noCountLine()
    }

    // ---- D422, D423: the top row and the swipes

    private fun monthName(m: Int, year: Int) =
        hebrew("calendar.month.$m") + " " + dev.omni.pilot.ui.isolate(year.toString())

    /** A manager on one trainer, with one appointment (a1, Monday 2 November 2026) returned for every range asked. */
    private fun showCalendar(
        view: CalendarView,
        day: LocalDate = monday,
        search: dev.omni.pilot.appointments.search.AppointmentSearchViewModel? = null,
    ): StaffCalendarViewModel {
        fake.on("GET", "/branches/b1/providers", page(listOf(providerJson("s1", "trainer"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(typeJson("t1", "trainer_session"))))
        fake.on("GET", "/branches/b1/availability", Answer.ok(availabilityJson(emptyList(), emptyList())))
        fake.on("GET", "/branches/b1/calendar", page(listOf(MemberFixtures.appointment("a1"))))
        val vm = StaffCalendarViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meStaff(ActingRole.manager)), prefs)
        runBlocking {
            vm.start()
            vm.select(day)
            vm.setView(view)
        }
        rule.setOmni {
            dispatcher = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
            StaffCalendarScreen(vm, onOpen = {}, onBook = { _, _, _ -> }, search = search)
        }
        return vm
    }

    private var dispatcher: OnBackPressedDispatcher? = null

    private fun back() = rule.runOnIdle { dispatcher!!.onBackPressed() }

    private fun backIsTheTabs() = rule.runOnIdle { !dispatcher!!.hasEnabledCallbacks() }

    // ---- D535: Back returns to the first view

    @Test fun `a calendar given another role's model starts that role's own first view`() {
        fake.on("GET", "/branches/b1/providers", page(listOf(providerJson("s1", "trainer"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(typeJson("t1", "trainer_session"))))
        fake.on("GET", "/branches/b1/availability", Answer.ok(availabilityJson(emptyList(), emptyList())))
        fake.on("GET", "/branches/b1/calendar", page(listOf(MemberFixtures.appointment("a1"))))
        val manager = StaffCalendarViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meStaff(ActingRole.manager)), prefs)
        val consultant = StaffCalendarViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.consultant, MemberFixtures.meStaff(ActingRole.consultant)), prefs)
        runBlocking {
            prefs.setCalendarView(ActingRole.consultant, CalendarView.week)
            manager.start()
            manager.setView(CalendarView.month)
            consultant.start()
        }
        var vm by mutableStateOf(manager)
        rule.setOmni {
            dispatcher = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
            StaffCalendarScreen(vm, onOpen = {}, onBook = { _, _, _ -> })
        }
        rule.waitUntil(5_000) { exists("month-grid") }
        // The same place in the shell now shows the consultant's calendar (a role that changed while it was on show).
        rule.runOnIdle { vm = consultant }
        rule.waitUntil(5_000) { exists("week-grid") }
        assertTrue("on the consultant's first view Back is the tab's", backIsTheTabs())
        assertEquals(CalendarView.week, runBlocking { prefs.calendarView(ActingRole.consultant).first() })
        // And Back works for the consultant's own calendar.
        runBlocking { consultant.openDay(monday) }
        rule.waitUntil(5_000) { consultant.state.value.view == CalendarView.day }
        back()
        rule.waitUntil(5_000) { consultant.state.value.view == CalendarView.week }
        assertTrue(backIsTheTabs())
    }

    @Test fun `Back from a day opened in the month returns to the month and the next Back is the tab's`() {
        val vm = showCalendar(CalendarView.month)
        rule.waitUntil(5_000) { exists("month-day-$monday") }
        rule.onNodeWithTag("month-day-$monday").performClick()
        rule.waitUntil(5_000) { vm.state.value.view == CalendarView.day }
        rule.waitForIdle()
        back()
        rule.waitUntil(5_000) { vm.state.value.view == CalendarView.month }
        assertEquals(monday, vm.state.value.selected)
        rule.waitForIdle()
        assertTrue(backIsTheTabs())
    }

    @Test fun `Back with the view panel open closes it and leaves the view`() {
        val vm = showCalendar(CalendarView.month)
        rule.waitUntil(5_000) { exists("month-day-$monday") }
        rule.onNodeWithTag("month-day-$monday").performClick()
        rule.waitUntil(5_000) { vm.state.value.view == CalendarView.day }
        rule.waitForIdle()
        rule.onNodeWithTag("calendar-view-menu").performClick()
        rule.waitUntil(5_000) { exists("calendar-view-panel") }
        back()
        rule.waitUntil(5_000) { !exists("calendar-view-panel") }
        assertEquals(CalendarView.day, vm.state.value.view)
        rule.waitForIdle()
        back()
        rule.waitUntil(5_000) { vm.state.value.view == CalendarView.month }
    }

    @Test fun `Back after several view changes returns straight to the first view and remembers it`() {
        val vm = showCalendar(CalendarView.month)
        rule.waitUntil(5_000) { exists("month-grid") }
        runBlocking {
            vm.setView(CalendarView.week)
            vm.setView(CalendarView.list)
            vm.openDay(monday)
        }
        rule.waitUntil(5_000) { vm.state.value.view == CalendarView.day }
        rule.waitForIdle()
        back()
        rule.waitUntil(5_000) { vm.state.value.view == CalendarView.month }
        rule.waitUntil(5_000) { runBlocking { prefs.calendarView(ActingRole.manager).first() } == CalendarView.month }
    }

    @Test fun `Back keeps the day moved to in the Day view`() {
        val vm = showCalendar(CalendarView.week)
        rule.waitUntil(5_000) { exists("week-grid") }
        runBlocking {
            vm.openDay(monday)
            vm.select(monday.plusDays(1))
        }
        rule.waitUntil(5_000) { vm.state.value.view == CalendarView.day }
        rule.waitForIdle()
        back()
        rule.waitUntil(5_000) { vm.state.value.view == CalendarView.week }
        assertEquals(monday.plusDays(1), vm.state.value.selected)
    }

    @Test fun `on the first view Back is left to the tab`() {
        showCalendar(CalendarView.week)
        rule.waitUntil(5_000) { exists("week-grid") }
        rule.waitForIdle()
        assertTrue(backIsTheTabs())
    }

    @Test fun `no view has the Appointments heading, a switch or a period header`() {
        val vm = showCalendar(CalendarView.day)
        for (view in listOf(CalendarView.day, CalendarView.week, CalendarView.month, CalendarView.list)) {
            runBlocking { vm.setView(view) }
            rule.waitUntil(5_000) { exists("calendar-title") }
            rule.waitForIdle()
            assertTrue("no heading in $view", rule.onAllNodesWithText(hebrew(K.TABS_APPOINTMENTS)).fetchSemanticsNodes().isEmpty())
            assertTrue("no switch in $view", !exists("calendar-view-day"))
            for (tag in listOf("day-header", "week-header", "month-header")) assertTrue("no $tag in $view", !exists(tag))
        }
    }

    @Test fun `the title follows the view`() {
        val vm = showCalendar(CalendarView.month)
        rule.waitUntil(5_000) { exists("month-grid") }
        rule.onNodeWithTag("calendar-title").assertTextEquals(monthName(11, 2026))
        runBlocking { vm.select(LocalDate.of(2026, 11, 30)); vm.setView(CalendarView.week) }
        rule.waitUntil(5_000) { exists("week-grid") }
        rule.onNodeWithTag("calendar-title").assertTextEquals(hebrew("calendar.month.11") + TITLE_DASH + monthName(12, 2026))
    }

    @Test fun `a swipe on the week grid moves the selected day seven days on and reads that week`() {
        val vm = showCalendar(CalendarView.week)
        rule.waitUntil(5_000) { exists("week-pager-page-2026-11-01") && exists("appt-block-a1") }
        rule.onNodeWithTag("week-pager").performTouchInput { swipeRight() }
        rule.waitUntil(5_000) { vm.state.value.selected == monday.plusDays(7) }
        rule.waitUntil(5_000) { shown("week-pager-page-2026-11-08") && !shown("week-pager-page-2026-11-01") }
    }

    @Test fun `a swipe up on the month moves to the next month, carrying the day`() {
        val vm = showCalendar(CalendarView.month)
        rule.waitUntil(5_000) { exists("month-pager-page-2026-11-01") }
        rule.onNodeWithTag("month-pager").performTouchInput { swipeUp() }
        rule.waitUntil(5_000) { vm.state.value.selected == LocalDate.of(2026, 12, 2) }
        rule.waitUntil(5_000) { exists("month-pager-page-2026-12-01") }
    }

    @Test fun `a swipe on the day moves a day`() {
        val vm = showCalendar(CalendarView.day)
        rule.waitUntil(5_000) { exists("day-pager-page-2026-11-02") }
        rule.onNodeWithTag("day-pager").performTouchInput { swipeRight() }
        rule.waitUntil(5_000) { vm.state.value.selected == monday.plusDays(1) }
    }

    @Test fun `a swipe on the strip moves a week keeping the weekday`() {
        val vm = showCalendar(CalendarView.day)
        rule.waitUntil(5_000) { exists("strip-pager-page-2026-11-01") }
        rule.onNodeWithTag("strip-pager").performTouchInput { swipeRight() }
        rule.waitUntil(5_000) { vm.state.value.selected == monday.plusDays(7) }
        rule.waitUntil(5_000) { exists("strip-day-2026-11-09") }
    }

    @Test fun `Today returns to today and then hides`() {
        val vm = showCalendar(CalendarView.week, day = monday.minusDays(30))
        rule.waitUntil(5_000) { exists("calendar-today") }
        rule.onNodeWithTag("calendar-today").performClick()
        rule.waitUntil(5_000) { vm.state.value.selected == JerusalemTime.today() }
        rule.waitUntil(5_000) { !exists("calendar-today") }
    }

    @Test fun `the view menu changes the view`() {
        val vm = showCalendar(CalendarView.day)
        rule.waitUntil(5_000) { exists("calendar-view-menu") }
        rule.onNodeWithTag("calendar-view-menu").performClick()
        rule.onNodeWithTag("calendar-view-month").performClick()
        rule.waitUntil(5_000) { vm.state.value.view == CalendarView.month }
    }

    @Test fun `a neighbour week page drawn with the current state has no appointment block`() {
        showCalendar(CalendarView.week)
        rule.waitUntil(5_000) { exists("appt-block-a1") }
        rule.onNodeWithTag("week-pager").performTouchInput {
            down(center)
            moveBy(Offset(40f, 0f))
            moveBy(Offset(120f, 0f))
        }
        rule.waitUntil(5_000) { exists("week-pager-page-2026-11-08") }
        val onNext = hasTestTag("appt-block-a1") and hasAnyAncestor(hasTestTag("week-pager-page-2026-11-08"))
        val onCurrent = hasTestTag("appt-block-a1") and hasAnyAncestor(hasTestTag("week-pager-page-2026-11-01"))
        rule.onAllNodes(onNext).assertCountEquals(0)
        rule.onAllNodes(onCurrent).assertCountEquals(1)
        rule.onNodeWithTag("week-pager").performTouchInput { up() }
    }

    // ---- D533: the grids fill the screen

    private fun edges(tag: String) = rule.onNodeWithTag(tag).getBoundsInRoot().let { it.left.value to it.right.value }

    private fun showGrids(view: CalendarView) {
        fake.on("GET", "/branches/b1/providers", page(listOf(providerJson("s1", "trainer"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(typeJson("t1", "trainer_session"))))
        fake.on("GET", "/branches/b1/availability", Answer.ok(availabilityJson(emptyList(), emptyList())))
        fake.on("GET", "/branches/b1/calendar", page(emptyList()))
        val vm = StaffCalendarViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meStaff(ActingRole.manager)), prefs)
        runBlocking {
            vm.start()
            vm.select(monday)
            vm.setView(view)
        }
        rule.setOmni { StaffCalendarScreen(vm, onOpen = {}, onBook = { _, _, _ -> }) }
    }

    @Test fun `the week grid runs from edge to edge and ends at the bottom of the screen`() {
        showGrids(CalendarView.week)
        rule.waitUntil(5_000) { exists("week-grid") }
        assertEquals(0f to 400f, edges("week-pager"))
        assertEquals(800f, rule.onNodeWithTag("week-pager").getBoundsInRoot().bottom.value, 0.5f)
    }

    @Test fun `the month grid runs from edge to edge`() {
        showGrids(CalendarView.month)
        rule.waitUntil(5_000) { exists("month-grid") }
        assertEquals(0f to 400f, edges("month-pager"))
    }

    @Test fun `the day timeline runs from edge to edge`() {
        showGrids(CalendarView.day)
        rule.waitUntil(5_000) { exists("day-timeline") }
        assertEquals(0f to 400f, edges("day-pager"))
    }

    @Test fun `the Day view's week strip keeps the page margins`() {
        showGrids(CalendarView.day)
        rule.waitUntil(5_000) { exists("day-timeline") }
        assertEquals(16f to 384f, edges("strip-pager"))
    }

    @Test fun `the top row keeps its 16 dp margins`() {
        showGrids(CalendarView.week)
        rule.waitUntil(5_000) { exists("week-grid") }
        assertEquals(16f, rule.onNodeWithTag("calendar-view-menu").getBoundsInRoot().left.value, 0.5f)
    }

    // ---- S31: appointment search (D538)

    private fun searchModel(role: ActingRole = ActingRole.manager): dev.omni.pilot.appointments.search.AppointmentSearchViewModel {
        fake.on(
            "GET", dev.omni.pilot.appointments.search.SearchFixtures.PATH,
            dev.omni.pilot.appointments.search.SearchFixtures.page(listOf(dev.omni.pilot.appointments.search.SearchFixtures.appointmentHit("s-a1"))),
        )
        return dev.omni.pilot.appointments.search.AppointmentSearchViewModel(
            fake.api, ActingContext(fake.api, "b1", role, MemberFixtures.meStaff(role)), 0,
        )
    }

    @Test fun `the calendar's search icon opens the search page, and Back closes it with the view unchanged`() {
        val vm = showCalendar(CalendarView.month, search = searchModel())
        rule.waitUntil(5_000) { exists("month-day-$monday") }
        rule.onNodeWithTag("month-day-$monday").performClick()
        rule.waitUntil(5_000) { vm.state.value.view == CalendarView.day }
        rule.waitForIdle()
        rule.onNodeWithTag("calendar-search").performClick()
        rule.waitUntil(5_000) { exists("search-field") }
        back()
        rule.waitUntil(5_000) { !exists("search-page") }
        assertEquals("the view is as it was", CalendarView.day, vm.state.value.view)
        rule.waitForIdle()
        // The next Back is D535's: straight to the first view.
        back()
        rule.waitUntil(5_000) { vm.state.value.view == CalendarView.month }
    }

    @Test fun `a trainer's pill has search and views, no people`() {
        val vm = show(
            ActingRole.trainer, listOf(providerJson("s1", "trainer")), listOf(typeJson("t1", "trainer_session")), mutableListOf(),
            search = searchModel(ActingRole.trainer),
        )
        rule.waitUntil(5_000) { vm.state.value.ready }
        rule.waitForIdle()
        assertTrue(exists("calendar-search"))
        assertTrue(exists("calendar-view-menu"))
        assertTrue(!exists("calendar-people"))
    }

    @Test fun `returning from an opened result shows the search with its results`() {
        fake.on("GET", "/branches/b1/providers", page(listOf(providerJson("s1", "trainer"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(typeJson("t1", "trainer_session"))))
        fake.on("GET", "/branches/b1/availability", Answer.ok(availabilityJson(emptyList(), emptyList())))
        fake.on("GET", "/branches/b1/calendar", page(emptyList()))
        val vm = StaffCalendarViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meStaff(ActingRole.manager)), prefs)
        runBlocking { vm.start() }
        // One search model for the whole test, as the screen's back-stack entry keeps it; the screen itself is rebuilt.
        val search = searchModel()
        val opened = mutableListOf<String>()
        val tester = androidx.compose.ui.test.junit4.StateRestorationTester(rule)
        tester.setContent {
            dev.omni.pilot.ui.theme.OmniTheme(dev.omni.pilot.ui.theme.ThemePreference.light, androidx.compose.ui.unit.LayoutDirection.Ltr) {
                StaffCalendarScreen(vm, onOpen = { opened += it }, onBook = { _, _, _ -> }, search = search)
            }
        }
        rule.waitUntil(5_000) { exists("calendar-search") }
        rule.onNodeWithTag("calendar-search").performClick()
        rule.waitUntil(5_000) { exists("search-field") }
        rule.onNodeWithTag("search-field").performTextInput("da")
        rule.waitUntil(5_000) { exists("appt-row-s-a1") }
        rule.onNodeWithTag("appt-row-s-a1").performClick()
        assertEquals(listOf("s-a1"), opened)
        tester.emulateSavedInstanceStateRestore()
        rule.waitForIdle()
        assertTrue("the search is still open", exists("search-field"))
        assertTrue("with its results", exists("appt-row-s-a1"))
    }

    @Test fun `coming back from a result re-reads the search`() {
        fake.on("GET", "/branches/b1/providers", page(listOf(providerJson("s1", "trainer"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(typeJson("t1", "trainer_session"))))
        fake.on("GET", "/branches/b1/availability", Answer.ok(availabilityJson(emptyList(), emptyList())))
        fake.on("GET", "/branches/b1/calendar", page(emptyList()))
        val vm = StaffCalendarViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meStaff(ActingRole.manager)), prefs)
        runBlocking { vm.start() }
        val search = searchModel()
        // The first answer holds the appointment; the one after the return does not (it was cancelled meanwhile).
        fake.on(
            "GET", dev.omni.pilot.appointments.search.SearchFixtures.PATH,
            dev.omni.pilot.appointments.search.SearchFixtures.page(listOf(dev.omni.pilot.appointments.search.SearchFixtures.appointmentHit("s-a1"))),
            dev.omni.pilot.appointments.search.SearchFixtures.page(emptyList()),
        )
        val tester = androidx.compose.ui.test.junit4.StateRestorationTester(rule)
        tester.setContent {
            dev.omni.pilot.ui.theme.OmniTheme(dev.omni.pilot.ui.theme.ThemePreference.light, androidx.compose.ui.unit.LayoutDirection.Ltr) {
                StaffCalendarScreen(vm, onOpen = {}, onBook = { _, _, _ -> }, search = search)
            }
        }
        rule.waitUntil(5_000) { exists("calendar-search") }
        rule.onNodeWithTag("calendar-search").performClick()
        rule.waitUntil(5_000) { exists("search-field") }
        rule.onNodeWithTag("search-field").performTextInput("da")
        rule.waitUntil(5_000) { exists("appt-row-s-a1") }
        tester.emulateSavedInstanceStateRestore()
        rule.waitUntil(5_000) { exists("search-empty") }
        assertTrue("the cancelled appointment left the results", !exists("appt-row-s-a1"))
    }

    private fun typedText() =
        rule.onNodeWithTag("search-field").fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.EditableText].text

    private fun openSearchWithText(search: dev.omni.pilot.appointments.search.AppointmentSearchViewModel) {
        showCalendar(CalendarView.month, search = search)
        rule.waitUntil(5_000) { exists("calendar-search") }
        rule.onNodeWithTag("calendar-search").performClick()
        rule.waitUntil(5_000) { exists("search-field") }
        rule.onNodeWithTag("search-field").performTextInput("da")
        rule.waitUntil(5_000) { exists("appt-row-s-a1") }
    }

    private fun assertOpensEmpty(search: dev.omni.pilot.appointments.search.AppointmentSearchViewModel) {
        rule.waitUntil(5_000) { !exists("search-page") }
        assertEquals("", search.state.value.query)
        rule.waitForIdle()
        rule.onNodeWithTag("calendar-search").performClick()
        rule.waitUntil(5_000) { exists("search-field") }
        assertEquals("", typedText())
        assertTrue(!exists("appt-row-s-a1"))
        rule.onNodeWithTag("search-field").assertIsFocused()
    }

    @Test fun `closing the search and opening it again shows an empty field`() {
        val search = searchModel()
        openSearchWithText(search)
        rule.onNodeWithTag("search-close").performClick()
        assertOpensEmpty(search)
    }

    @Test fun `Back from the search and opening it again shows an empty field`() {
        val search = searchModel()
        openSearchWithText(search)
        back()
        assertOpensEmpty(search)
    }

    // ---- S31 fix pass: the page over the calendar

    @Test @Config(sdk = [35], qualifiers = "w400dp-h2600dp")
    fun `a tap on the search page's edge does not reach the calendar`() {
        val booked = mutableListOf<Booked>()
        val day = JerusalemTime.weekOf(JerusalemTime.today().plusDays(7))[3]
        show(
            ActingRole.manager, listOf(providerJson("s1", "trainer")), listOf(typeJson("t1", "trainer_session")), booked,
            day = day, view = CalendarView.week, search = searchModel(),
        )
        rule.waitUntil(5_000) { exists("week-body-$day") && exists("calendar-search") }
        rule.onNodeWithTag("calendar-search").performClick()
        rule.waitUntil(5_000) { exists("search-field") }
        val d = density
        // Taps down both edges, where the page's own padding is blank: in the Week view any of them would book.
        rule.onRoot().performTouchInput {
            var y = 20f
            while (y < height) {
                click(Offset(8f * d, y))
                click(Offset(width - 8f * d, y))
                y += 120f * d
            }
        }
        rule.waitForIdle()
        assertTrue("no booking opened under the search", booked.isEmpty())
    }

    @Test fun `the calendar under the search page is hidden from accessibility`() {
        showCalendar(CalendarView.month, search = searchModel())
        rule.waitUntil(5_000) { exists("calendar-view-menu") && exists("month-grid") }
        rule.onNodeWithTag("calendar-search").performClick()
        rule.waitUntil(5_000) { exists("search-field") }
        rule.waitForIdle()
        assertTrue("the view menu is hidden", !exists("calendar-view-menu"))
        assertTrue("the month grid is hidden", !exists("month-grid"))
        back()
        rule.waitUntil(5_000) { exists("calendar-view-menu") && exists("month-grid") }
    }

    @Test fun `coming back from a result leaves the keyboard down`() {
        fake.on("GET", "/branches/b1/providers", page(listOf(providerJson("s1", "trainer"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(typeJson("t1", "trainer_session"))))
        fake.on("GET", "/branches/b1/availability", Answer.ok(availabilityJson(emptyList(), emptyList())))
        fake.on("GET", "/branches/b1/calendar", page(emptyList()))
        val vm = StaffCalendarViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meStaff(ActingRole.manager)), prefs)
        runBlocking { vm.start() }
        val search = searchModel()
        val tester = androidx.compose.ui.test.junit4.StateRestorationTester(rule)
        tester.setContent {
            dev.omni.pilot.ui.theme.OmniTheme(dev.omni.pilot.ui.theme.ThemePreference.light, androidx.compose.ui.unit.LayoutDirection.Ltr) {
                StaffCalendarScreen(vm, onOpen = {}, onBook = { _, _, _ -> }, search = search)
            }
        }
        rule.waitUntil(5_000) { exists("calendar-search") }
        rule.onNodeWithTag("calendar-search").performClick()
        rule.waitUntil(5_000) { exists("search-field") }
        rule.waitForIdle()
        rule.onNodeWithTag("search-field").assertIsFocused()
        rule.onNodeWithTag("search-field").performTextInput("da")
        rule.waitUntil(5_000) { exists("appt-row-s-a1") }
        tester.emulateSavedInstanceStateRestore()
        rule.waitUntil(5_000) { exists("appt-row-s-a1") }
        rule.waitForIdle()
        rule.onNodeWithTag("search-field").assertIsNotFocused()
    }
}
