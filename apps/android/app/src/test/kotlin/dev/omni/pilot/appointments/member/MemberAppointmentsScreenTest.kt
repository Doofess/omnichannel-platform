package dev.omni.pilot.appointments.member

import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.test.swipeUp
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import dev.omni.pilot.ui.assertWhatsAppLogo
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.appointments.detail.LocalExternalLinks
import org.junit.Assert.assertNull
import org.junit.Before
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.CalendarView
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.shell.Prefs
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.ui.theme.OmniTheme
import dev.omni.pilot.ui.theme.ThemePreference
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.Form
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.unit.LayoutDirection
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

    /** On screen, not just composed: a neighbour page may stay composed beside the one on show, clipped to nothing. */
    private fun shown(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().any { it.boundsInRoot.width > 100f && it.boundsInRoot.height > 100f }

    private fun pick(view: String) {
        rule.onNodeWithTag("calendar-view-menu").performClick()
        rule.onNodeWithTag("calendar-view-$view").performClick()
    }

    private fun show(
        trainer: Boolean = true,
        whatsapp: String? = null,
        opened: MutableList<String> = mutableListOf(),
        links: ExternalLinks = ExternalLinks { true },
        search: dev.omni.pilot.appointments.search.AppointmentSearchViewModel? = null,
    ) {
        fake.on("GET", "/branches/b1/appointments", page(listOf(MemberFixtures.appointment("a1"))))
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberFixtures.member(trainer = trainer)))
        fake.on("GET", "/public/branches/b1", Answer.ok(MemberFixtures.branch(whatsapp)))
        val vm = MemberAppointmentsViewModel(fake.api, MemberFixtures.acting(fake))
        rule.setOmni {
            CompositionLocalProvider(LocalExternalLinks provides links) {
                MemberAppointmentsScreen(vm, prefs, onOpen = { opened += it }, onBookSelf = { opened += "book-self" }, search = search)
            }
        }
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
        rule.assertWhatsAppLogo("message-branch")
        assertTrue(!exists("book-self"))
    }

    @Before fun cleanNote() = Feedback.clear()

    @Test fun `the message button shows the note when no app can open the link`() {
        val asked = mutableListOf<String>()
        show(trainer = false, whatsapp = "https://wa.me/1", links = ExternalLinks { asked += it; false })
        rule.waitUntil(5_000) { exists("message-branch") }
        rule.onNodeWithTag("message-branch").performClick()
        assertEquals(listOf("https://wa.me/1"), asked)
        assertEquals(K.COMMON_LINK_UNAVAILABLE, Feedback.message.value)
    }

    @Test fun `the message button shows no note when the link opens`() {
        show(trainer = false, whatsapp = "https://wa.me/1", links = ExternalLinks { true })
        rule.waitUntil(5_000) { exists("message-branch") }
        rule.onNodeWithTag("message-branch").performClick()
        assertNull(Feedback.message.value)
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
        pick("week")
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
        pick("week")
        rule.waitUntil(5_000) { exists("week-grid") && exists("appt-block-a2") }
        rule.waitForIdle()
        assertTrue("no count line in the week", !exists("view-count"))
        assertTrue(rule.onAllNodesWithText(hebrew(K.CALENDAR_COUNT_ONE)).fetchSemanticsNodes().isEmpty())
        pick("month")
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("month-chip-a2"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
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
        pick("day")
        rule.waitUntil(5_000) { exists("appt-block-a2") }
        rule.onNodeWithTag("strip-day-$other").performClick()
        rule.waitUntil(5_000) { !exists("appt-block-a2") }
        rule.waitForIdle()
        assertTrue("no empty-day line", !exists("day-empty"))
        assertTrue(rule.onAllNodesWithText(hebrew(K.CALENDAR_EMPTY_DAY)).fetchSemanticsNodes().isEmpty())
    }

    @Test fun `a member has the top row, no heading and no switch`() {
        show()
        rule.waitUntil(5_000) { exists("appt-row-a1") }
        assertTrue(exists("calendar-title"))
        assertTrue(exists("calendar-view-menu"))
        assertTrue(!exists("calendar-view-day"))
        assertTrue(rule.onAllNodesWithText(hebrew(K.TABS_APPOINTMENTS)).fetchSemanticsNodes().isEmpty())
        pick("week")
        rule.waitUntil(5_000) { exists("week-grid") }
        assertTrue(!exists("week-header"))
    }

    @Test fun `a sideways swipe on the member's week moves a week`() {
        show()
        rule.waitUntil(5_000) { exists("appt-row-a1") }
        pick("week")
        val sunday = JerusalemTime.weekOf(JerusalemTime.today()).first()
        rule.waitUntil(5_000) { exists("week-pager-page-$sunday") }
        rule.onNodeWithTag("week-pager").performTouchInput { swipeRight() }
        rule.waitUntil(5_000) { shown("week-pager-page-${sunday.plusWeeks(1)}") && !shown("week-pager-page-$sunday") }
        assertTrue("Today comes back", exists("calendar-today"))
    }

    @Test fun `a swipe up on the member's month moves a month`() {
        show()
        rule.waitUntil(5_000) { exists("appt-row-a1") }
        pick("month")
        val first = JerusalemTime.today().withDayOfMonth(1)
        rule.waitUntil(5_000) { exists("month-pager-page-$first") }
        rule.onNodeWithTag("month-pager").performTouchInput { swipeUp() }
        rule.waitUntil(5_000) { shown("month-pager-page-${first.plusMonths(1)}") && !shown("month-pager-page-$first") }
    }

    @Test fun `the member's day view swipes the strip a week and the timeline a day`() {
        show()
        rule.waitUntil(5_000) { exists("appt-row-a1") }
        pick("day")
        val today = JerusalemTime.today()
        val sunday = JerusalemTime.weekOf(today).first()
        rule.waitUntil(5_000) { exists("strip-pager-page-$sunday") && exists("day-pager-page-$today") }
        rule.onNodeWithTag("day-pager").performTouchInput { swipeRight() }
        rule.waitUntil(5_000) { exists("day-pager-page-${today.plusDays(1)}") }
        rule.onNodeWithTag("strip-pager").performTouchInput { swipeRight() }
        rule.waitUntil(5_000) { exists("strip-pager-page-${sunday.plusWeeks(1)}") }
    }

    @Test fun `a day opened from the month stays open after the screen is recreated`() {
        fake.on("GET", "/branches/b1/appointments", page(listOf(MemberFixtures.appointment("a1"))))
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberFixtures.member(trainer = true)))
        fake.on("GET", "/public/branches/b1", Answer.ok(MemberFixtures.branch(null)))
        val vm = MemberAppointmentsViewModel(fake.api, MemberFixtures.acting(fake))
        val tester = StateRestorationTester(rule)
        tester.setContent {
            OmniTheme(ThemePreference.light, LayoutDirection.Rtl) {
                CompositionLocalProvider(LocalStrings provides StringContext(Lang.he, Form.slash)) {
                    MemberAppointmentsScreen(vm, prefs, onOpen = {}, onBookSelf = {})
                }
            }
        }
        rule.waitUntil(5_000) { exists("appt-row-a1") }
        pick("month")
        val today = JerusalemTime.today()
        val day = today.withDayOfMonth(if (today.dayOfMonth == 1) 2 else 1)
        rule.waitUntil(5_000) { exists("month-day-$day") }
        rule.onNodeWithTag("month-day-$day").performClick()
        rule.waitUntil(5_000) { exists("day-pager-page-$day") }
        tester.emulateSavedInstanceStateRestore()
        rule.waitForIdle()
        rule.waitForIdle()
        assertTrue("the Day view is still on show", exists("day-pager"))
        assertTrue("the same day is selected", exists("day-pager-page-$day"))
        assertTrue("not back on the month", !exists("month-grid"))
    }

    private var dispatcher: androidx.activity.OnBackPressedDispatcher? = null

    private fun showWithBack(search: dev.omni.pilot.appointments.search.AppointmentSearchViewModel? = null) {
        fake.on("GET", "/branches/b1/appointments", page(listOf(MemberFixtures.appointment("a1"))))
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberFixtures.member(trainer = true)))
        fake.on("GET", "/public/branches/b1", Answer.ok(MemberFixtures.branch(null)))
        val vm = MemberAppointmentsViewModel(fake.api, MemberFixtures.acting(fake))
        rule.setOmni {
            dispatcher = androidx.activity.compose.LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
            MemberAppointmentsScreen(vm, prefs, onOpen = {}, onBookSelf = {}, search = search)
        }
    }

    private fun back() = rule.runOnIdle { dispatcher!!.onBackPressed() }

    // ---- D535: Back returns to the first view

    @Test fun `Back from a day opened in the month returns to the month`() {
        runBlocking { prefs.setCalendarView(ActingRole.member, CalendarView.month) }
        showWithBack()
        val today = JerusalemTime.today()
        val day = today.withDayOfMonth(if (today.dayOfMonth == 1) 2 else 1)
        rule.waitUntil(5_000) { exists("month-day-$day") }
        rule.onNodeWithTag("month-day-$day").performClick()
        rule.waitUntil(5_000) { exists("day-pager-page-$day") }
        rule.waitForIdle()
        back()
        rule.waitUntil(5_000) { exists("month-day-$day") && !exists("day-pager") }
        rule.waitForIdle()
        assertTrue("the next Back is the tab's", rule.runOnIdle { !dispatcher!!.hasEnabledCallbacks() })
    }

    @Test fun `Back after choosing another view returns to the first and remembers it`() {
        showWithBack()
        rule.waitUntil(5_000) { exists("appt-row-a1") }
        pick("month")
        rule.waitUntil(5_000) { exists("month-grid") }
        rule.waitUntil(5_000) { runBlocking { prefs.calendarView(ActingRole.member).first() } == CalendarView.month }
        rule.waitForIdle()
        back()
        rule.waitUntil(5_000) { exists("appt-row-a1") && !exists("month-grid") }
        rule.waitUntil(5_000) { runBlocking { prefs.calendarView(ActingRole.member).first() } == CalendarView.list }
    }

    @Test fun `the member's month grid runs from edge to edge and the top row keeps its margins`() {
        show()
        rule.waitUntil(5_000) { exists("calendar-view-menu") }
        pick("month")
        rule.waitUntil(5_000) { exists("month-grid") }
        val b = rule.onNodeWithTag("month-pager").getBoundsInRoot()
        assertEquals(0f, b.left.value, 0.5f)
        assertEquals(400f, b.right.value, 0.5f)
        assertEquals(16f, rule.onNodeWithTag("calendar-view-menu").getBoundsInRoot().left.value, 0.5f)
    }

    @Test fun `the member's Day view keeps its week strip inside the page margins`() {
        show()
        rule.waitUntil(5_000) { exists("calendar-view-menu") }
        pick("day")
        rule.waitUntil(5_000) { exists("strip-pager") }
        val b = rule.onNodeWithTag("strip-pager").getBoundsInRoot()
        assertEquals(16f, b.left.value, 0.5f)
        assertEquals(384f, b.right.value, 0.5f)
    }

    // ---- S31: a member's own appointment search (D538)

    private fun searchModel(): dev.omni.pilot.appointments.search.AppointmentSearchViewModel {
        fake.on(
            "GET", dev.omni.pilot.appointments.search.SearchFixtures.PATH,
            dev.omni.pilot.appointments.search.SearchFixtures.page(listOf(dev.omni.pilot.appointments.search.SearchFixtures.appointmentHit("s-a1"))),
        )
        return dev.omni.pilot.appointments.search.AppointmentSearchViewModel(fake.api, MemberFixtures.acting(fake), 0)
    }

    @Test fun `a member's appointments screen has the search icon and opens the same page`() {
        val opened = mutableListOf<String>()
        show(opened = opened, search = searchModel())
        rule.waitUntil(5_000) { exists("calendar-search") }
        rule.onNodeWithTag("calendar-search").performClick()
        rule.waitUntil(5_000) { exists("search-field") }
        rule.onNodeWithTag("search-field").performTextInput("da")
        rule.waitUntil(5_000) { exists("appt-row-s-a1") }
        rule.onNodeWithTag("appt-row-s-a1").performClick()
        assertEquals(listOf("s-a1"), opened)
    }

    @Test fun `without a search model the member's pill has no search icon`() {
        show()
        rule.waitUntil(5_000) { exists("calendar-view-menu") }
        assertTrue(!exists("calendar-search"))
    }

    @Test fun `Back closes a member's search first and leaves the view`() {
        showWithBack(search = searchModel())
        rule.waitUntil(5_000) { exists("appt-row-a1") }
        pick("month")
        rule.waitUntil(5_000) { exists("month-grid") }
        rule.waitUntil(5_000) { runBlocking { prefs.calendarView(ActingRole.member).first() } == CalendarView.month }
        rule.waitForIdle()
        rule.onNodeWithTag("calendar-search").performClick()
        rule.waitUntil(5_000) { exists("search-field") }
        back()
        rule.waitUntil(5_000) { !exists("search-page") }
        assertTrue("still on the month", exists("month-grid"))
        rule.waitForIdle()
        back()
        rule.waitUntil(5_000) { runBlocking { prefs.calendarView(ActingRole.member).first() } == CalendarView.list }
    }

    @Test fun `the member's calendar under the search page is hidden from accessibility`() {
        showWithBack(search = searchModel())
        rule.waitUntil(5_000) { exists("calendar-view-menu") }
        rule.onNodeWithTag("calendar-search").performClick()
        rule.waitUntil(5_000) { exists("search-field") }
        rule.waitForIdle()
        assertTrue("the view menu is hidden", !exists("calendar-view-menu"))
        back()
        rule.waitUntil(5_000) { exists("calendar-view-menu") }
    }
}
