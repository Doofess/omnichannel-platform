package dev.omni.pilot.appointments.staff

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.CalendarView
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.member.MemberFixtures.query
import dev.omni.pilot.calendar.GRID_HOUR_DP
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.appointments.staff.StaffFixtures.providerJson
import dev.omni.pilot.appointments.staff.StaffFixtures.typeJson
import dev.omni.pilot.appointments.staff.ToursFixtures.BASE
import dev.omni.pilot.appointments.staff.ToursFixtures.GIVERS
import dev.omni.pilot.appointments.staff.ToursFixtures.giver
import dev.omni.pilot.appointments.staff.ToursFixtures.tour
import dev.omni.pilot.shell.Prefs
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import java.io.File
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class StaffCalendarToursTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val file = File(System.getProperty("java.io.tmpdir"), "tours-cal-${UUID.randomUUID()}.preferences_pb")
    private val prefs = Prefs(PreferenceDataStoreFactory.create(scope = scope) { file })
    private val monday = LocalDate.of(2026, 11, 2)

    @After fun tearDown() {
        scope.cancel()
        file.delete()
    }

    private fun exists(tag: String, unmerged: Boolean = false) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = unmerged).fetchSemanticsNodes().isNotEmpty()

    private fun program(tours: List<String> = listOf(tour("t1"))) {
        fake.on("GET", "/branches/b1/providers", page(listOf(providerJson("c1", "consultant"), providerJson("s1", "trainer"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(typeJson("t9", "consultant_meeting"))))
        fake.on("GET", "/branches/b1/calendar", page(emptyList()))
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        fake.on("GET", "/branches/b1/availability", Answer.ok(StaffFixtures.availabilityJson(emptyList(), emptyList())))
        fake.on("GET", GIVERS, page(listOf(giver("g1", "Dana R"), giver("g2", "Eli R"))))
        fake.on("GET", BASE, page(tours))
        fake.on("GET", "/branches/b1/me/card", Answer.ok(StaffFixtures.cardOk))
    }

    private fun vm(role: ActingRole, me: Me) = StaffCalendarViewModel(fake.api, ActingContext(fake.api, "b1", role, me), prefs)

    private fun toursQueries() = fake.requestsTo("GET", BASE).map { query(it.query) }

    // ---- model

    @Test fun `a receptionist starts on My tours, first among the entries, reading their own tours`() = runBlocking {
        program()
        val vm = vm(ActingRole.receptionist, ToursFixtures.receptionist("g1"))
        vm.start()
        vm.select(monday)
        val s = vm.state.value
        assertEquals("mine", s.tourKey)
        assertEquals(listOf("mine", "g2"), s.tourEntries.map { it.key })
        assertEquals(listOf("t1"), s.tours.map { it.id })
        assertTrue(toursQueries().all { it["giver_staff_id"] == "g1" })
    }

    @Test fun `a manager starts on a provider and reads tours only after picking a giver`() = runBlocking {
        program()
        val vm = vm(ActingRole.manager, ToursFixtures.manager())
        vm.start()
        assertNull(vm.state.value.tourKey)
        assertEquals("a manager is no giver, so there is no My tours", listOf("g1", "g2"), vm.state.value.tourEntries.map { it.key })
        assertTrue(fake.requestsTo("GET", BASE).isEmpty())
        vm.setTours("g2")
        assertEquals("g2", vm.state.value.tourKey)
        assertEquals("g2", toursQueries().last()["giver_staff_id"])
        // Picking a provider again leaves tour mode and drops the tours.
        vm.setProvider("s1")
        assertNull(vm.state.value.tourKey)
        assertTrue(vm.state.value.tours.isEmpty())
    }

    @Test fun `the choice is remembered`() = runBlocking {
        program()
        val first = vm(ActingRole.manager, ToursFixtures.manager())
        first.start()
        first.setTours("g2")
        val again = vm(ActingRole.manager, ToursFixtures.manager())
        again.start()
        assertEquals("g2", again.state.value.tourKey)
    }

    @Test fun `trainers and consultants never ask for tours or givers`() = runBlocking {
        program()
        for ((role, me) in listOf(ActingRole.trainer to ToursFixtures.trainer(), ActingRole.consultant to ToursFixtures.me(ActingRole.consultant, "c1"))) {
            val vm = vm(role, me)
            vm.start()
            vm.setView(CalendarView.week)
            vm.setView(CalendarView.month)
            vm.setView(CalendarView.list)
            assertTrue(vm.state.value.tourEntries.isEmpty())
        }
        assertTrue(fake.requestsTo("GET", BASE).isEmpty())
        assertTrue(fake.requestsTo("GET", GIVERS).isEmpty())
    }

    @Test fun `every view reads the tours of its period`() = runBlocking {
        program()
        val vm = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        vm.start()
        vm.select(monday)
        vm.setView(CalendarView.week)
        vm.setView(CalendarView.month)
        vm.setView(CalendarView.list)
        val spans = toursQueries().map { Duration.between(Instant.parse(it.getValue("from")), Instant.parse(it.getValue("to"))).toDays() }.toSet()
        assertTrue("a week, a month and the list's 14 days were read: $spans", spans.containsAll(listOf(7L, 30L, 14L)))
        assertEquals(listOf("t1"), vm.state.value.tours.map { it.id })
    }

    // ---- screen

    private fun show(
        vm: StaffCalendarViewModel,
        opened: MutableList<String> = mutableListOf(),
        booked: MutableList<Pair<LocalDate, String?>> = mutableListOf(),
    ) {
        rule.setOmni {
            StaffCalendarScreen(
                vm, onOpen = {}, onBook = { _, _, _ -> },
                onOpenTour = { opened += it }, onBookTour = { d, g -> booked += d to g },
            )
        }
    }

    @Test fun `tour blocks show in the day, week, month and list views and open the tour`() {
        program()
        val vm = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        runBlocking { vm.start(); vm.select(monday) }
        val opened = mutableListOf<String>()
        show(vm, opened)
        rule.waitUntil(5_000) { exists("tour-block-t1") }
        rule.onNodeWithTag("tour-block-t1").performScrollTo().performClick()
        assertEquals(listOf("t1"), opened)
        runBlocking { vm.setView(CalendarView.week) }
        rule.waitUntil(5_000) { exists("tour-block-t1") && exists("week-grid") }
        runBlocking { vm.setView(CalendarView.month) }
        rule.waitUntil(5_000) { exists("month-chip-t1", unmerged = true) }
        runBlocking { vm.setView(CalendarView.list) }
        rule.waitUntil(5_000) { exists("tour-row-t1") }
        rule.onNodeWithTag("tour-row-t1").performScrollTo().performClick()
        assertEquals(listOf("t1", "t1"), opened)
    }

    @Test fun `a tour block says Tour, the guest, the time and the giver, not by colour alone`() {
        program(listOf(tour("t1", guest = "Guy" to "+972501112222"), tour("t2", startsAt = "2026-11-02T09:00:00Z", endsAt = "2026-11-02T09:10:00Z", guest = null)))
        val vm = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        runBlocking { vm.start(); vm.select(monday) }
        show(vm)
        rule.waitUntil(5_000) { exists("tour-block-t1") && exists("tour-block-t2") }
        fun described(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().config[SemanticsProperties.ContentDescription].joinToString()
        assertEquals(hebrew(K.TOURS_A11Y, "name" to "Guy", "time" to "10:00–10:10", "giver" to "Dana R"), described("tour-block-t1"))
        assertEquals("an erased guest is just a tour", hebrew(K.TOURS_A11Y_ERASED, "time" to "11:00–11:10", "giver" to "Dana R"), described("tour-block-t2"))
    }

    @Test fun `the plus button opens New tour for My tours and not appointment booking`() {
        program()
        val booked = mutableListOf<Pair<LocalDate, String?>>()
        val rec = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        runBlocking { rec.start(); rec.select(monday) }
        show(rec, booked = booked)
        rule.waitUntil(5_000) { exists("add-tour") }
        assertFalse("tour mode has no appointment booking", exists("add-booking"))
        rule.onNodeWithTag("add-tour").performClick()
        assertEquals(listOf(monday to null), booked)
    }

    // 2600 dp tall: the 17 hours of 144 dp fit, so the tapped spot is on screen whatever the opening scroll would be.
    @Test @Config(sdk = [35], qualifiers = "w400dp-h2600dp")
    fun `a tap on an empty week spot on My tours opens New tour for that day with no giver`() {
        program()
        val day = JerusalemTime.weekOf(JerusalemTime.today().plusDays(7))[3]
        val booked = mutableListOf<Pair<LocalDate, String?>>()
        val rec = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        runBlocking { rec.start(); rec.select(day); rec.setView(CalendarView.week) }
        var density = 1f
        rule.setOmni {
            density = LocalDensity.current.density
            StaffCalendarScreen(rec, onOpen = {}, onBook = { _, _, _ -> }, onBookTour = { d, g -> booked += d to g })
        }
        rule.waitUntil(5_000) { exists("week-body-$day") }
        rule.onNodeWithTag("week-body-$day").performTouchInput { click(Offset(10f, 4.5f * GRID_HOUR_DP * density)) }
        assertEquals(listOf(day to null), booked)
    }

    @Test fun `a manager on a giver entry books for that giver`() {
        program()
        val booked = mutableListOf<Pair<LocalDate, String?>>()
        val mgr = vm(ActingRole.manager, ToursFixtures.manager())
        runBlocking { mgr.start(); mgr.select(monday); mgr.setTours("g2") }
        show(mgr, booked = booked)
        rule.waitUntil(5_000) { exists("add-tour") }
        rule.onNodeWithTag("add-tour").performClick()
        assertEquals(listOf(monday to "g2"), booked)
    }

    @Test fun `a role that only sees tours gets no plus button`() {
        program()
        val fit = vm(ActingRole.fitness_manager, ToursFixtures.fitnessManager())
        runBlocking { fit.start(); fit.select(monday); fit.setTours("g2") }
        show(fit)
        rule.waitUntil(5_000) { exists("tour-block-t1") }
        rule.waitForIdle()
        assertFalse(exists("add-tour"))
    }

    @Test fun `the picker lists My tours first and the other givers by name`() {
        program()
        val vm = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        runBlocking { vm.start(); vm.select(monday) }
        show(vm)
        rule.waitUntil(5_000) { exists("calendar-people") }
        rule.onNodeWithTag("calendar-people").performClick()
        rule.waitUntil(5_000) { exists("tours-mine") && exists("tours-g2") }
        assertFalse("the receptionist's own giver entry is My tours", exists("tours-g1"))
        rule.onNodeWithTag("tours-g2").performClick()
        rule.waitUntil(5_000) { vm.state.value.tourKey == "g2" }
    }

    @Test fun `a chosen tour entry is named under the title`() {
        program()
        val vm = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        runBlocking { vm.start(); vm.select(monday) }
        show(vm)
        rule.waitUntil(5_000) { exists("calendar-person") }
        rule.onNodeWithTag("calendar-person").assertTextEquals(hebrew(K.TOURS_MINE))
        rule.onNodeWithTag("calendar-people").performClick()
        rule.waitUntil(5_000) { exists("tours-g2") }
        rule.onNodeWithTag("tours-g2").performClick()
        rule.waitUntil(5_000) { vm.state.value.tourKey == "g2" }
        rule.waitForIdle()
        rule.onNodeWithTag("calendar-person").assertTextEquals(hebrew(K.TOURS_LABEL) + " · Eli R")
    }

    @Test fun `a tours entry shows no count line or empty message above the week and month`() {
        program(tours = emptyList())
        val vm = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        runBlocking {
            vm.start()
            vm.select(monday)
            vm.setView(CalendarView.week)
        }
        show(vm)
        rule.waitUntil(5_000) { exists("week-grid") }
        rule.waitForIdle()
        assertTrue("no count line in the week", !exists("view-count"))
        assertTrue(rule.onAllNodesWithText(NO_TOURS_HE).fetchSemanticsNodes().isEmpty())
        runBlocking { vm.setView(CalendarView.month) }
        rule.waitUntil(5_000) { exists("month-grid") }
        rule.waitForIdle()
        assertTrue("no count line in the month", !exists("view-count"))
        assertTrue(rule.onAllNodesWithText(NO_TOURS_HE).fetchSemanticsNodes().isEmpty())
    }

    @Test fun `an empty tours list says nothing`() {
        program(tours = emptyList())
        val vm = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        runBlocking {
            vm.start()
            vm.select(monday)
            vm.setView(CalendarView.list)
        }
        show(vm)
        rule.waitUntil(5_000) { exists("tour-list") }
        rule.waitForIdle()
        assertTrue("no empty message", !exists("tour-list-empty"))
        assertTrue(rule.onAllNodesWithText(NO_TOURS_HE).fetchSemanticsNodes().isEmpty())
    }

    @Test fun `a tours entry month swipes to the next month`() {
        program()
        val vm = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        runBlocking { vm.start(); vm.select(monday); vm.setView(CalendarView.month) }
        show(vm)
        rule.waitUntil(5_000) { exists("month-pager-page-2026-11-01") }
        rule.onNodeWithTag("month-pager").performTouchInput { swipeUp() }
        rule.waitUntil(5_000) { vm.state.value.selected == LocalDate.of(2026, 12, 2) }
        rule.waitUntil(5_000) { exists("month-pager-page-2026-12-01") }
    }

    private companion object {
        /** The empty message the calendar and the tours list no longer show (D419), once `tours.empty.calendar`. */
        const val NO_TOURS_HE = "אין סיורים בטווח הזה"
    }
}
