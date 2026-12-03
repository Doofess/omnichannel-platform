package dev.omni.pilot.shell

import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasAnyChild
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.detail.DetailFixtures
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.member.MemberFixtures.start
import dev.omni.pilot.appointments.staff.StaffFixtures
import dev.omni.pilot.appointments.staff.ToursFixtures
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.members.MemberPageFixtures
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.openMenuTab
import dev.omni.pilot.testing.meJson
import dev.omni.pilot.testing.testDeskTickets
import dev.omni.pilot.testing.testInstallationId
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.LeaveGuard
import java.io.File
import java.time.LocalTime
import java.time.ZonedDateTime
import java.util.UUID
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Tab taps (D283), where Back goes, and the lifetime of per-entry models. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class TabStackNavigationTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private var env: TestEnv? = null
    private val file = File(System.getProperty("java.io.tmpdir"), "tabstack-${UUID.randomUUID()}.preferences_pb")

    @Before fun clearFeedback() = Feedback.clear()

    @After fun tearDown() {
        Feedback.clear()
        env?.close()
        file.delete()
    }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun at(h: Int, m: Int) = ZonedDateTime.of(JerusalemTime.today(), LocalTime.of(h, m), JerusalemTime.ZONE).toInstant().toString()

    private fun systemBack() {
        rule.waitForIdle()
        rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        rule.waitForIdle()
    }

    private fun staff(vararg roles: String, acting: ActingRole = ActingRole.manager, tours: Boolean = false, unread: Int? = null, memberJson: String? = null): AppServices {
        val e = TestEnv(SessionStatus.Authenticated("u1")).also { env = it }
        val fake = e.fake
        val appt = DetailFixtures.appt(actions = """["move"]""", startsAt = at(9, 0), endsAt = at(10, 0))
        fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", staff = roles.toList(), appointmentGrants = true, tourGrants = tours, staffId = if (tours) "g1" else null, memberId = if (memberJson != null) "m1" else null)))
        if (memberJson != null) fake.on("GET", "/branches/b1/members/m1", Answer.ok(memberJson))
        if (tours) {
            fake.on("GET", ToursFixtures.BASE, page(emptyList()))
            fake.on("GET", ToursFixtures.GIVERS, page(listOf(ToursFixtures.giver("g1", "Dana R", free = true))))
            fake.on("POST", ToursFixtures.BASE, Answer.Reply(201, """{"data":${ToursFixtures.tour("new1")},"request_id":"r"}"""))
            fake.on("GET", "${ToursFixtures.BASE}/new1", Answer.ok(ToursFixtures.tour("new1")))
        }
        fake.on("GET", "/branches/b1/me/card", Answer.ok(StaffFixtures.cardOk))
        if (unread != null) fake.on("GET", "/branches/b1/me/activity/count", Answer.ok("""{"count":$unread}"""))
        fake.on("GET", "/branches/b1/providers", page(listOf(StaffFixtures.providerJson("s1", "trainer", "Noa"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(StaffFixtures.typeJson("t1", "trainer_session"), StaffFixtures.typeJson("t2", "consultant_meeting"))))
        fake.on("GET", "/branches/b1/calendar", page(listOf(appt)))
        fake.on("GET", "/branches/b1/appointments/a1", Answer.ok(appt))
        fake.on("GET", "/branches/b1/members", page(listOf(MemberFixtures.member())))
        if (memberJson == null) fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberPageFixtures.json()))
        fake.on("GET", "/branches/b1/members/m1/packages", page(emptyList()))
        fake.on("GET", "/branches/b1/appointments", page(listOf(MemberFixtures.appointment("a1"))))
        fake.on("POST", "/branches/b1/appointments", Answer.ok(MemberFixtures.appointment("a1")))
        fake.on(
            "GET", "/branches/b1/availability",
            Answer.ok(
                StaffFixtures.availabilityJson(
                    free = listOf(StaffFixtures.freeJson(at(9, 0), at(12, 0))),
                    starts = listOf(start(at(9, 0)), start(at(9, 30))),
                ),
            ),
        )
        fake.on(
            "GET", "/me/colours",
            Answer.ok("""{"types":[{"appointment_type_id":"t1","kind":"trainer_session","name_he":"x","name_en":"Session","colour":{"key":"blue","source":"default"}}]}"""),
        )
        val s = AppServices(
            api = fake.api, auth = e.auth, gate = e.gate, prefs = Prefs(PreferenceDataStoreFactory.create(scope = e.scope) { file }),
            pilotBranchId = e.branchId, installationId = testInstallationId, deskTickets = testDeskTickets(), scope = e.scope, clock = { 0L },
        )
        runBlocking { s.prefs.setActingRole("a1", "b1", acting) }
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("tab-appointments") }
        return s
    }

    // A touch click lands under the glass bar for a row scrolled to the bottom edge; the action does not.
    private fun tap(tag: String) {
        rule.onNodeWithTag(tag).performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
    }

    /** A bar tab, or (Branch and Settings) the same destination chosen from the side menu. */
    private fun tab(name: String) {
        if (name == "branch" || name == "settings") rule.openMenuTab(name) else rule.onNodeWithTag("tab-$name").performClick()
    }

    private fun openMemberPage() {
        tab("home")
        rule.waitUntil(5_000) { exists("home-members") }
        rule.onNodeWithTag("home-members").performClick()
        rule.waitUntil(5_000) { exists("member-card-m1") }
        rule.onNodeWithTag("member-card-m1").performClick()
        rule.waitUntil(5_000) { exists("member-book") }
    }

    @Test fun `switching tabs keeps the stack, tapping the active tab pops to root`() {
        staff("manager")
        // Home: root -> members list.
        rule.waitUntil(5_000) { exists("home-members") }
        rule.onNodeWithTag("home-members").performClick()
        rule.waitUntil(5_000) { exists("members") }
        tab("settings")
        rule.waitUntil(5_000) { exists("sign-out") }
        tab("home")
        rule.waitUntil(5_000) { exists("members") }
        assertTrue("another tab keeps the stack", !exists("home"))
        tab("home")
        rule.waitUntil(5_000) { exists("home") }
        assertTrue("the active tab's tap pops to its root", !exists("members"))
        // Inbox: root -> a notice (Settings has no page of its own any more).
        val item = notice("Moved", "2026-10-29T10:01:00Z")
        env!!.fake.on("GET", "/branches/b1/me/activity", feed(item))
        env!!.fake.on("GET", "/branches/b1/me/notifications/n1", Answer.ok(item))
        tab("activity")
        rule.waitUntil(5_000) { exists("inbox-item-n1") }
        rule.onNodeWithTag("inbox-item-n1").performClick()
        rule.waitUntil(5_000) { exists("inbox-detail") }
        tab("appointments")
        rule.waitUntil(5_000) { exists("staff-calendar") }
        tab("activity")
        rule.waitUntil(5_000) { exists("inbox-detail") }
        tab("activity")
        rule.waitUntil(5_000) { exists("activity-list") }
        assertTrue(!exists("inbox-detail"))
    }

    @Test fun `a decision made while Activity is not shown reads the count again`() {
        staff("manager", unread = 2)
        val reads = { env!!.fake.requestsTo("GET", "/branches/b1/me/activity/count").size }
        rule.waitUntil(5_000) { exists("tab-home") && reads() > 0 && dev.omni.pilot.requests.RequestChanges.subscribers.value > 0 }
        assertTrue("Activity is not shown", !exists("activity-list"))
        val before = reads()
        dev.omni.pilot.requests.RequestChanges.changed("r1")
        rule.waitUntil(5_000) { reads() > before }
    }

    @Test fun `tapping the active tab does not leave a page that is mid-save`() {
        staff("manager")
        rule.waitUntil(5_000) { exists("home-members") }
        rule.onNodeWithTag("home-members").performClick()
        rule.waitUntil(5_000) { exists("members") }
        // What the series form does while it saves: BlockLeaving(busy) holds the guard.
        rule.runOnUiThread { LeaveGuard.hold() }
        try {
            tab("home")
            rule.waitForIdle()
            assertTrue("the page stays while it saves", exists("members") && !exists("home"))
        } finally {
            rule.runOnUiThread { LeaveGuard.release() }
        }
        tab("home")
        rule.waitUntil(5_000) { exists("home") }
        assertTrue(!exists("members"))
    }

    @Test fun `a double tap on the members card through the tab shell opens the list once`() {
        staff("manager")
        rule.waitUntil(5_000) { exists("home-members") }
        val press = rule.onNodeWithTag("home-members").fetchSemanticsNode().config[SemanticsActions.OnClick].action!!
        rule.runOnUiThread { press(); press() }
        rule.waitUntil(5_000) { exists("members") }
        // One Back from a list pushed twice would land on the first copy.
        systemBack()
        rule.waitUntil(5_000) { exists("home") }
        assertTrue(!exists("members"))
    }

    @Test fun `tapping the active Activity tab pops the open notice to the list`() {
        staff("manager")
        val item = """{"id":"n1","kind":"appointment","title":"Moved","body":"Now","target":{"kind":"appointment","id":"a1"},""" +
            """"created_at":"2026-10-29T10:00:00Z","read_at":"2026-10-29T10:01:00Z"}"""
        env!!.fake.on("GET", "/branches/b1/me/activity", feed(item))
        env!!.fake.on("GET", "/branches/b1/me/notifications/n1", Answer.ok(item))
        tab("activity")
        rule.waitUntil(5_000) { exists("inbox-item-n1") }
        rule.onNodeWithTag("inbox-item-n1").performClick()
        rule.waitUntil(5_000) { exists("inbox-detail") }
        tab("activity")
        rule.waitUntil(5_000) { exists("activity-list") }
        assertTrue(!exists("inbox-detail"))
    }

    @Test fun `the staff calendar has no Members button`() {
        staff("manager")
        tab("appointments")
        rule.waitUntil(5_000) { exists("staff-calendar") }
        assertTrue(!exists("members-open"))
    }

    @Test fun `Members opened from Home keeps the Home tab selected, and Back returns to Home`() {
        staff("manager")
        rule.waitUntil(5_000) { exists("home-members") }
        rule.onNodeWithTag("home-members").performClick()
        rule.waitUntil(5_000) { exists("members") }
        rule.onNodeWithTag("tab-home").assertIsSelected()
        systemBack()
        rule.waitUntil(5_000) { exists("home") }
        assertTrue(!exists("members"))
    }

    @Test fun `system back from the booking form returns to the calendar`() {
        staff("manager")
        tab("appointments")
        rule.waitUntil(5_000) { exists("free-w1:0") }
        rule.onNodeWithTag("free-w1:0").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("booking") }
        systemBack()
        rule.waitUntil(5_000) { exists("staff-calendar") }
        assertTrue(!exists("booking"))
    }

    private fun pickInForm(field: String, id: String) {
        // The form's frame can be up before its fields are (a slow runner shows the screen tag first).
        rule.waitUntil(5_000) { exists(field) }
        rule.onNodeWithTag(field).performClick()
        rule.waitUntil(5_000) { exists("$field-$id") }
        rule.onNodeWithTag("$field-$id").performClick()
        rule.waitForIdle()
    }

    @Test fun `the plus button opens a blank form`() {
        staff("manager")
        env!!.fake.on("GET", "/branches/b1/providers", page(listOf(StaffFixtures.providerJson("s1", "trainer", "Noa"), StaffFixtures.providerJson("s2", "trainer", "Ron"))))
        env!!.fake.on("GET", "/branches/b1/appointment-types", page(listOf(StaffFixtures.typeJson("t1", "trainer_session"), StaffFixtures.typeJson("t3", "couples_session"))))
        tab("appointments")
        rule.waitUntil(5_000) { exists("add-booking") }
        rule.onNodeWithTag("add-booking").performClick()
        rule.waitUntil(5_000) { exists("book-type") }
        rule.onNodeWithTag("book-staff").assertIsNotEnabled()
        assertTrue("no member list or times yet", !exists("member-m1") && !exists("week-header"))
        pickInForm("book-type", "t1")
        pickInForm("book-staff", "s2")
        rule.waitUntil(5_000) { exists("member-m1") }
    }

    @Test fun `tour and back and tour then back leaves the form in one step`() {
        staff("manager", tours = true)
        tab("appointments")
        rule.waitUntil(5_000) { exists("add-booking") }
        rule.onNodeWithTag("add-booking").performClick()
        rule.waitUntil(5_000) { exists("book-type") }
        pickInForm("book-type", "tour")
        rule.waitUntil(5_000) { exists("tour-book-screen") }
        assertTrue("the booking form was replaced, not kept under", !exists("booking"))
        pickInForm("book-type", "t1")
        rule.waitUntil(5_000) { exists("booking") }
        assertTrue(!exists("tour-book-screen"))
        pickInForm("book-type", "tour")
        rule.waitUntil(5_000) { exists("tour-book-screen") }
        systemBack()
        rule.waitUntil(5_000) { exists("staff-calendar") }
        assertTrue(!exists("booking") && !exists("tour-book-screen"))
    }

    @Test fun `system back from the booking form returns to the member page that opened it`() {
        staff("manager")
        openMemberPage()
        tap("member-book")
        rule.waitUntil(5_000) { exists("booking") }
        systemBack()
        rule.waitUntil(5_000) { exists("member-page") }
        assertTrue(!exists("booking"))
    }

    @Test fun `an appointment booked from a member page opened on Home returns to that member page`() {
        staff("manager")
        openMemberPage()
        tap("member-book")
        rule.waitUntil(5_000) { exists("member-picked") }
        pickInForm("book-type", "t1")
        rule.waitUntil(5_000) { exists("strip-day-${JerusalemTime.today()}") }
        rule.onNodeWithTag("strip-day-${JerusalemTime.today()}").performClick()
        rule.waitUntil(5_000) { exists("time-${at(9, 0)}") }
        tap("time-${at(9, 0)}")
        tap("book-open")
        rule.waitUntil(5_000) { exists("book-confirm") }
        tap("book-confirm")
        rule.waitUntil(5_000) { !exists("booking") }
        assertTrue("back on the member page, not the saved appointment", exists("member-page") && !exists("appointment-detail"))
        rule.onNodeWithTag("tab-home").assertIsSelected()
    }

    @Test fun `Book on a member page opens the booking form with that member already picked`() {
        staff("manager")
        openMemberPage()
        tap("member-book")
        rule.waitUntil(5_000) { exists("booking") }
        rule.waitUntil(5_000) { exists("member-picked") }
        rule.onNode(hasTestTag("member-picked-name") and hasAnyChild(hasText("Dana"))).assertExists()
    }

    @Test fun `in-app back from a detail opened from a member page returns to that member page`() {
        staff("manager")
        openMemberPage()
        tap("appt-row-a1")
        rule.waitUntil(5_000) { exists("appointment-detail") }
        rule.onNodeWithTag("appt-back").assertDoesNotExist()
        systemBack()
        rule.waitUntil(5_000) { exists("member-page") }
        assertTrue("not the members list", !exists("members"))
    }

    // Back events inside the enter transition of the page [tag] opens: the clock is held, so the page has not settled.
    private fun openAndBackAtOnce(tag: String, backs: Int) {
        rule.waitForIdle()
        val press = rule.onNodeWithTag(tag).fetchSemanticsNode().config[SemanticsActions.OnClick].action!!
        rule.mainClock.autoAdvance = false
        rule.runOnUiThread { press() }
        repeat(3) { rule.mainClock.advanceTimeByFrame() } // a few frames into the enter transition
        repeat(backs) {
            rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
            rule.mainClock.advanceTimeByFrame()
        }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
    }

    /**
     * The staff calendar's List view, chosen from the view menu. The top bar takes another layout once the providers load
     * (search, people and views move to a line of their own), which builds the view menu anew: a press that comes before
     * that is lost with the old button, so the menu is pressed only once the people button is there.
     */
    private fun showCalendarList() {
        rule.waitUntil(5_000) { exists("staff-calendar") && exists("calendar-people") }
        rule.onNodeWithTag("calendar-view-menu").performClick()
        rule.waitUntil(5_000) { exists("calendar-view-list") }
        rule.onNodeWithTag("calendar-view-list").performClick()
        rule.waitUntil(5_000) { exists("appt-row-a1") }
    }

    @Test fun `system Back while a page is still opening returns to the page that opened it`() {
        staff("manager")
        rule.waitUntil(5_000) { exists("home-members") }
        openAndBackAtOnce("home-members", backs = 1)
        rule.waitUntil(5_000) { exists("home") }
        assertTrue("the list that was opening is gone", !exists("members"))
    }

    // D535: the calendar takes Back to its first view only once it has settled. During a page change Back belongs to the
    // change: it leaves a page that is opening, and does nothing while the calendar comes back.
    @Test fun `system Back while an appointment opens from the calendar leaves the appointment and keeps the view`() {
        staff("manager")
        tab("appointments")
        showCalendarList()
        openAndBackAtOnce("appt-row-a1", backs = 1)
        rule.waitUntil(5_000) { exists("staff-calendar") }
        assertTrue("the appointment that was opening is gone", !exists("appointment-detail"))
        assertTrue("the calendar still shows the list", exists("appt-row-a1"))
    }

    @Test fun `a second system Back while the calendar comes back from an appointment does nothing`() {
        staff("manager")
        tab("appointments")
        showCalendarList()
        tap("appt-row-a1")
        rule.waitUntil(5_000) { exists("appointment-detail") }
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        repeat(3) { rule.mainClock.advanceTimeByFrame() } // a few frames into the return
        rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        rule.mainClock.advanceTimeByFrame()
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        rule.waitUntil(5_000) { exists("staff-calendar") && !exists("appointment-detail") }
        assertTrue("the calendar still shows the list", exists("appt-row-a1"))
    }

    @Test fun `system Back while another tab is still opening goes Home, as it does once the tab has settled`() {
        staff("manager")
        tab("appointments")
        rule.waitUntil(5_000) { exists("staff-calendar") }
        openAndBackAtOnce("tab-activity", backs = 1)
        rule.waitUntil(5_000) { exists("home") }
    }

    @Test fun `two system Backs while a page is still opening go back one page, not two`() {
        staff("manager")
        rule.waitUntil(5_000) { exists("home-members") }
        rule.onNodeWithTag("home-members").performClick()
        rule.waitUntil(5_000) { exists("member-card-m1") }
        openAndBackAtOnce("member-card-m1", backs = 2)
        rule.waitUntil(5_000) { exists("members") }
        assertTrue("the page that was opening is gone", !exists("member-page"))
        assertTrue("not Home", !exists("home"))
    }

    @Test fun `a popped member page releases its retained model`() {
        val s = staff("manager")
        fun memberModels() = s.retainedKeys().filter { ":memberPage:" in it }
        openMemberPage()
        assertTrue(memberModels().toString(), memberModels().size == 1)
        // Only saved by a tab switch: the model stays.
        tab("settings")
        rule.waitUntil(5_000) { exists("sign-out") }
        rule.waitForIdle()
        assertTrue("a saved entry keeps its model", memberModels().size == 1)
        tab("home")
        rule.waitUntil(5_000) { exists("member-book") }
        systemBack()
        rule.waitUntil(5_000) { exists("members") }
        rule.waitForIdle()
        assertTrue("a popped entry releases its model: ${memberModels()}", memberModels().isEmpty())
    }

    @Test fun `back targets survive a visit to another tab`() {
        staff("manager")
        openMemberPage()
        tab("settings")
        rule.waitUntil(5_000) { exists("sign-out") }
        tab("home")
        rule.waitUntil(5_000) { exists("member-book") }
        tap("member-book")
        rule.waitUntil(5_000) { exists("booking") }
        systemBack()
        rule.waitUntil(5_000) { exists("member-page") }
        tap("appt-row-a1")
        rule.waitUntil(5_000) { exists("appointment-detail") }
        rule.onNodeWithTag("appt-back").assertDoesNotExist()
        systemBack()
        rule.waitUntil(5_000) { exists("member-page") }
        systemBack()
        rule.waitUntil(5_000) { exists("members") }
    }

    @Test fun `back targets from a detail opened on Home and its member link`() {
        staff("manager", "trainer", acting = ActingRole.trainer)
        // Home (the trainer's next appointment) -> detail -> member page -> booking form, then Back all the way.
        rule.waitUntil(5_000) { exists("next-appointment") }
        rule.onNodeWithTag("next-appointment").performClick()
        rule.waitUntil(5_000) { exists("appointment-detail") }
        assertTrue("opened the detail, not left on Home", !exists("home"))
        rule.onNodeWithTag("tab-home").assertIsSelected()
        // The detail's frame shows while the appointment still loads; the member link comes with it.
        rule.waitUntil(5_000) { exists("appt-member-link") }
        tap("appt-member-link")
        rule.waitUntil(5_000) { exists("member-book") }
        tap("member-book")
        rule.waitUntil(5_000) { exists("booking") }
        systemBack()
        rule.waitUntil(5_000) { exists("member-page") }
        systemBack()
        rule.waitUntil(5_000) { exists("appointment-detail") }
        // D414: the detail was opened from Home, so Back goes to Home, not through the calendar.
        systemBack()
        rule.waitUntil(5_000) { exists("home") }
        assertTrue("not the calendar", !exists("staff-calendar"))
    }

    private fun bookTour() {
        rule.waitUntil(5_000) { exists("tour-book-screen") }
        rule.onNodeWithTag("tour-name").performTextInput("Guy")
        rule.onNodeWithTag("tour-phone").performTextInput("0501234567")
        rule.onNodeWithTag("tour-book").performClick()
        rule.waitUntil(5_000) { exists("tour-detail") }
    }

    private fun newAppointmentFromHome() {
        rule.waitUntil(5_000) { exists("home-new-appointment") }
        rule.onNodeWithTag("home-new-appointment").performClick()
        rule.waitUntil(5_000) { exists("book-type") }
    }

    @Test fun `New appointment from Home opens the form with Tour in its type list, keeps Home selected and Back returns to Home`() {
        staff("receptionist", acting = ActingRole.receptionist, tours = true)
        newAppointmentFromHome()
        rule.onNodeWithTag("tab-home").assertIsSelected()
        rule.onNodeWithTag("book-type").performClick()
        rule.waitUntil(5_000) { exists("book-type-tour") }
        rule.onNodeWithTag("book-type").performClick()
        systemBack()
        rule.waitUntil(5_000) { exists("home") }
        assertTrue("not the calendar", !exists("staff-calendar"))
    }

    @Test fun `a tour picked in the form opened from Home opens in the Appointments tab, and Back goes to the calendar, then Home`() {
        staff("receptionist", acting = ActingRole.receptionist, tours = true)
        newAppointmentFromHome()
        pickInForm("book-type", "tour")
        bookTour()
        rule.onNodeWithTag("tab-appointments").assertIsSelected()
        assertTrue("the form is gone", !exists("tour-book-screen"))
        systemBack()
        rule.waitUntil(5_000) { exists("staff-calendar") }
        rule.onNodeWithTag("tab-appointments").assertIsSelected()
        systemBack()
        rule.waitUntil(5_000) { exists("home") }
        rule.onNodeWithTag("tab-home").assertIsSelected()
    }

    // The Appointments tab keeps its stack while another tab shows (D283), but D414 puts the calendar right under the tour.
    @Test fun `a tour booked from Home has the calendar beneath it, not a page left open in the Appointments tab`() {
        staff("receptionist", acting = ActingRole.receptionist, tours = true)
        tab("appointments")
        rule.waitUntil(5_000) { exists("add-tour") }
        rule.onNodeWithTag("add-tour").performClick()
        rule.waitUntil(5_000) { exists("tour-book-screen") }
        tab("home")
        newAppointmentFromHome()
        pickInForm("book-type", "tour")
        bookTour()
        rule.onNodeWithTag("tab-appointments").assertIsSelected()
        systemBack()
        rule.waitUntil(5_000) { exists("staff-calendar") }
        assertTrue("not the form left open in the tab", !exists("tour-book-screen"))
        systemBack()
        rule.waitUntil(5_000) { exists("home") }
    }

    @Test fun `an appointment booked from Home opens in the Appointments tab, and Back goes to the calendar, then Home`() {
        staff("manager")
        newAppointmentFromHome()
        pickInForm("book-type", "t1")
        rule.waitUntil(5_000) { exists("member-m1") }
        rule.onNodeWithTag("member-m1").performClick()
        rule.waitUntil(5_000) { exists("strip-day-${JerusalemTime.today()}") }
        rule.onNodeWithTag("strip-day-${JerusalemTime.today()}").performClick()
        rule.waitUntil(5_000) { exists("time-${at(9, 0)}") }
        tap("time-${at(9, 0)}")
        tap("book-open")
        rule.waitUntil(5_000) { exists("book-confirm") }
        tap("book-confirm")
        rule.waitUntil(5_000) { exists("appointment-detail") }
        rule.onNodeWithTag("tab-appointments").assertIsSelected()
        assertTrue("the form is gone", !exists("booking"))
        systemBack()
        rule.waitUntil(5_000) { exists("staff-calendar") }
        systemBack()
        rule.waitUntil(5_000) { exists("home") }
        rule.onNodeWithTag("tab-home").assertIsSelected()
    }

    @Test fun `Book with the trainer from a member's Home opens self-booking, and Back returns to Home`() {
        staff(acting = ActingRole.member, memberJson = MemberFixtures.member())
        rule.waitUntil(5_000) { exists("home-book-self") }
        rule.onNodeWithTag("home-book-self").performClick()
        rule.waitUntil(5_000) { exists("self-booking") }
        rule.onNodeWithTag("tab-home").assertIsSelected()
        systemBack()
        rule.waitUntil(5_000) { exists("home") }
        assertTrue(!exists("self-booking"))
    }

    @Test fun `a tour booked from the calendar opens in place of the form, and Back returns to the calendar`() {
        staff("receptionist", acting = ActingRole.receptionist, tours = true)
        tab("appointments")
        rule.waitUntil(5_000) { exists("add-tour") }
        rule.onNodeWithTag("add-tour").performClick()
        bookTour()
        rule.onNodeWithTag("tab-appointments").assertIsSelected()
        systemBack()
        rule.waitUntil(5_000) { exists("staff-calendar") }
        assertTrue("not the form", !exists("tour-book-screen"))
        assertTrue("not Home", !exists("home"))
    }

    private fun openNotice() {
        val item = notice("Moved", "2026-10-29T10:01:00Z")
        env!!.fake.on("GET", "/branches/b1/me/activity", feed(item))
        env!!.fake.on("GET", "/branches/b1/me/notifications/n1", Answer.ok(item))
        tab("activity")
        rule.waitUntil(5_000) { exists("inbox-item-n1") }
        rule.onNodeWithTag("inbox-item-n1").performClick()
        rule.waitUntil(5_000) { exists("inbox-detail") }
    }

    @Test fun `Home opens on its own first screen while another tab has a page open (L11)`() {
        staff("manager")
        openNotice()
        tab("home")
        rule.waitUntil(5_000) { exists("home") }
        rule.onNodeWithTag("tab-home").assertIsSelected()
        assertTrue("Home shows the notice", !exists("inbox-detail"))
        tab("activity")
        rule.waitUntil(5_000) { exists("inbox-detail") }
        rule.onNodeWithTag("tab-activity").assertIsSelected()
    }

    @Test fun `a tab keeps its open page across visits to two other tabs and Home (L11)`() {
        staff("manager")
        openNotice()
        tab("appointments")
        rule.waitUntil(5_000) { exists("staff-calendar") }
        tab("home")
        rule.waitUntil(5_000) { exists("home") }
        rule.onNodeWithTag("tab-home").assertIsSelected()
        assertTrue("Home shows the notice", !exists("inbox-detail"))
        tab("settings")
        rule.waitUntil(5_000) { exists("sign-out") }
        tab("activity")
        rule.waitUntil(5_000) { exists("inbox-detail") }
        rule.onNodeWithTag("tab-activity").assertIsSelected()
    }

    @Test fun `two tabs and Home each keep their own open page (L11)`() {
        staff("manager")
        // Home: the members list. Inbox: a notice.
        rule.waitUntil(5_000) { exists("home-members") }
        rule.onNodeWithTag("home-members").performClick()
        rule.waitUntil(5_000) { exists("members") }
        openNotice()
        tab("appointments")
        rule.waitUntil(5_000) { exists("staff-calendar") }
        tab("settings")
        rule.waitUntil(5_000) { exists("sign-out") }
        tab("activity")
        rule.waitUntil(5_000) { exists("inbox-detail") }
        tab("home")
        rule.waitUntil(5_000) { exists("members") }
        rule.onNodeWithTag("tab-home").assertIsSelected()
        tab("appointments")
        rule.waitUntil(5_000) { exists("staff-calendar") }
        rule.onNodeWithTag("tab-appointments").assertIsSelected()
        tab("activity")
        rule.waitUntil(5_000) { exists("inbox-detail") }
        tab("home")
        rule.waitUntil(5_000) { exists("members") }
    }

    private fun openNextFromHome() {
        rule.waitUntil(5_000) { exists("next-appointment") }
        rule.onNodeWithTag("next-appointment").performClick()
        rule.waitUntil(5_000) { exists("appointment-detail") }
    }

    @Test fun `tapping the highlighted Home tab pops an appointment opened from Home`() {
        staff("manager", "trainer", acting = ActingRole.trainer)
        openNextFromHome()
        tab("home")
        rule.waitUntil(5_000) { exists("home") }
        assertTrue(!exists("appointment-detail"))
        assertTrue(!exists("staff-calendar"))
    }

    @Test fun `Home keeps the page that was open there while another tab is shown`() {
        staff("manager", "trainer", acting = ActingRole.trainer)
        openNextFromHome()
        tab("settings")
        rule.waitUntil(5_000) { exists("sign-out") }
        rule.onNodeWithTag("tab-home").assertIsNotSelected()
        tab("home")
        rule.waitUntil(5_000) { exists("appointment-detail") }
        rule.onNodeWithTag("tab-home").assertIsSelected()
        systemBack()
        rule.waitUntil(5_000) { exists("home") }
    }

    private fun openNoticeAppointment() {
        val item = notice("Moved", "2026-10-29T10:01:00Z")
        env!!.fake.on("GET", "/branches/b1/me/activity", feed(item))
        env!!.fake.on("GET", "/branches/b1/me/notifications/n1", Answer.ok(item))
        tab("activity")
        rule.waitUntil(5_000) { exists("inbox-item-n1") }
        rule.onNodeWithTag("inbox-item-n1").performClick()
        rule.waitUntil(5_000) { exists("inbox-open") }
        rule.onNodeWithTag("inbox-open").performClick()
        rule.waitUntil(5_000) { exists("appointment-detail") }
    }

    @Test fun `an appointment opened from a notice keeps Inbox selected, and Back returns to the notice, then the list`() {
        staff("manager")
        openNoticeAppointment()
        rule.onNodeWithTag("tab-activity").assertIsSelected()
        systemBack()
        rule.waitUntil(5_000) { exists("inbox-detail") }
        assertTrue("not the calendar", !exists("staff-calendar"))
        systemBack()
        rule.waitUntil(5_000) { exists("activity-list") }
    }

    @Test fun `a new acting role returns to Home from an appointment opened there`() {
        val s = staff("manager", "trainer", acting = ActingRole.trainer)
        openNextFromHome()
        runBlocking { s.prefs.setActingRole("a1", "b1", ActingRole.manager) }
        rule.waitUntil(5_000) { exists("home") }
        assertTrue(!exists("appointment-detail"))
    }

    // The role is changed in the Settings tab, so the page opened from Home is in Home's saved stack at that moment.
    @Test fun `a new acting role drops an appointment left open on Home while another tab is shown`() {
        val s = staff("manager", "trainer", acting = ActingRole.trainer)
        openNextFromHome()
        tab("settings")
        rule.waitUntil(5_000) { exists("sign-out") }
        runBlocking { s.prefs.setActingRole("a1", "b1", ActingRole.manager) }
        rule.waitForIdle()
        tab("home")
        rule.waitUntil(5_000) { exists("home") }
        assertTrue("the page built for the old role is gone", !exists("appointment-detail"))
    }

    // Issue #161: the role is changed with the chip in Settings itself (nothing else is open), then Home is tapped.
    @Test fun `Home shows its own screen after the acting role is changed in Settings`() {
        staff("manager", "trainer", acting = ActingRole.manager)
        tab("settings")
        rule.waitUntil(5_000) { exists("sign-out") }
        rule.onNodeWithTag("role-trainer").performScrollTo().performClick()
        rule.waitForIdle()
        tab("home")
        rule.waitUntil(5_000) { exists("home") }
        assertTrue("Settings is gone", !exists("sign-out"))
    }

    @Test fun `a new acting role drops an appointment opened from a notice`() {
        val s = staff("manager", "trainer", acting = ActingRole.manager)
        openNoticeAppointment()
        tab("settings")
        rule.waitUntil(5_000) { exists("sign-out") }
        runBlocking { s.prefs.setActingRole("a1", "b1", ActingRole.trainer) }
        rule.waitForIdle()
        tab("activity")
        rule.waitUntil(5_000) { exists("activity-list") }
        assertTrue("the page built for the old role is gone", !exists("appointment-detail") && !exists("inbox-detail"))
    }

    // Two Back events inside the exit transition of the first: the clock is held, so the second falls in it.
    private fun twiceBackWithinTransition() {
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        rule.mainClock.advanceTimeByFrame() // one frame into the exit transition, which runs for a few hundred ms
        rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
    }

    @Test fun `two system Backs in a row from the booking form land on the calendar, not Home`() {
        staff("manager")
        tab("appointments")
        rule.waitUntil(5_000) { exists("free-w1:0") }
        rule.onNodeWithTag("free-w1:0").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("booking") }
        twiceBackWithinTransition()
        rule.waitUntil(5_000) { exists("staff-calendar") }
        assertTrue("not Home", !exists("home"))
    }

    @Test fun `two system Backs in a row from a detail land on the member page, not the members list`() {
        staff("manager")
        openMemberPage()
        tap("appt-row-a1")
        rule.waitUntil(5_000) { exists("appointment-detail") }
        rule.onNodeWithTag("appt-back").assertDoesNotExist()
        twiceBackWithinTransition()
        rule.waitForIdle()
        rule.waitUntil(5_000) { exists("member-page") }
        assertTrue("not the members list", !exists("members"))
    }

    @Test fun `a tab tap that pops to root releases the popped member page`() {
        val s = staff("manager")
        openMemberPage()
        tab("home")
        rule.waitUntil(5_000) { exists("home") }
        rule.waitForIdle()
        assertTrue(s.retainedKeys().toString(), s.retainedKeys().none { ":memberPage:" in it || it.startsWith("Home:members:") })
    }

    @Test fun `a push about a request opens it in the Activity tab, and Back returns to the list`() {
        val s = staff("manager")
        val fake = env!!.fake
        fake.on("POST", "/branches/b1/me/notifications/n1/read", Answer.ok("""{"id":"n1","read_at":"2026-10-29T10:05:00Z"}"""))
        fake.on("GET", "/branches/b1/credit-requests/r1", Answer.ok(dev.omni.pilot.requests.RequestFixtures.json(id = "r1")))
        fake.on("GET", "/branches/b1/me/activity", list())
        s.pendingTap.value = dev.omni.pilot.inbox.NotificationTap("n1", "b1", "credit_request", "r1")
        rule.waitUntil(5_000) { exists("request-card") }
        rule.onNodeWithTag("tab-activity").assertIsSelected()
        assertTrue(fake.requestsTo("POST", "/branches/b1/me/notifications/n1/read").isNotEmpty())
        systemBack()
        rule.waitUntil(5_000) { exists("activity-list") }
        assertTrue(!exists("request-card"))
    }

    @Test fun `the Activity tab carries a red count that the shell reads for the acting role`() {
        staff("manager", unread = 3)
        val fake = env!!.fake
        // The tab item merges its icon, so the badge is read from the unmerged tree.
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("activity-badge"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("activity-badge", useUnmergedTree = true).assertTextEquals("3")
        assertEquals("manager", fake.requestsTo("GET", "/branches/b1/me/activity/count").first().headers["x-acting-role"])
    }

    @Test fun `a role switch puts the chip back on All and reads the count again for the new role`() {
        val s = staff("manager", "trainer", acting = ActingRole.manager)
        val fake = env!!.fake
        fake.on("GET", "/branches/b1/me/activity", list())
        fake.on("GET", "/branches/b1/me/activity/count", Answer.ok("""{"count":2}"""))
        tab("activity")
        rule.waitUntil(5_000) { exists("activity-chip-unread") }
        rule.onNodeWithTag("activity-chip-unread").performClick()
        rule.waitUntil(5_000) { fake.requestsTo("GET", "/branches/b1/me/activity").any { "filter=unread" in it.query } }
        rule.onNodeWithTag("activity-chip-unread").assertIsSelected()
        runBlocking { s.prefs.setActingRole("a1", "b1", ActingRole.trainer) }
        rule.waitUntil(5_000) { fake.requestsTo("GET", "/branches/b1/me/activity/count").any { it.headers["x-acting-role"] == "trainer" } }
        rule.waitUntil(5_000) { exists("activity-chip-all") }
        rule.onNodeWithTag("activity-chip-all").assertIsSelected()
        rule.onNodeWithTag("activity-chip-unread").assertIsNotSelected()
        // Back to the first role: its old list (on Unread) was released, so the chip is on All again.
        val managerReads = fake.requestsTo("GET", "/branches/b1/me/activity").count { it.headers["x-acting-role"] == "manager" }
        runBlocking { s.prefs.setActingRole("a1", "b1", ActingRole.manager) }
        rule.waitUntil(5_000) {
            fake.requestsTo("GET", "/branches/b1/me/activity").count { it.headers["x-acting-role"] == "manager" } > managerReads
        }
        rule.waitUntil(5_000) { exists("activity-chip-all") }
        rule.onNodeWithTag("activity-chip-all").assertIsSelected()
    }

    private fun notice(title: String, readAt: String?) =
        """{"id":"n1","kind":"appointment","title":"$title","body":"Body","target":{"kind":"appointment","id":"a1"},""" +
            """"created_at":"2026-10-29T10:00:00Z","read_at":${readAt?.let { "\"$it\"" }}}"""

    /** The Activity feed holding these notices (each is item n1 of the feed). */
    private fun feed(vararg notices: String) =
        list(*notices.map { n -> """{"type":"notice","id":"n1","at":"2026-10-29T10:00:00Z","attention":true,"notice":$n,"request":null,"notice_ids":[]}""" }.toTypedArray())

    private fun list(vararg rows: String) =
        Answer.Reply(200, """{"data":[${rows.joinToString(",")}],"page":{"next_cursor":null,"has_more":false,"as_of":"2026-10-29T10:00:00Z"},"request_id":"r"}""")

    private fun shown(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    @Test fun `inbox detail reads again after a language switch`() {
        val s = staff("manager")
        val fake = env!!.fake
        val lang = java.util.concurrent.atomic.AtomicReference("he")
        fake.on("GET", "/me") { Answer.ok(meJson(admission = "admitted", staff = listOf("manager"), appointmentGrants = true, language = lang.get())) }
        fake.on("GET", "/branches/b1/me/activity") { feed(notice(if (lang.get() == "he") "שונה" else "Moved", "2026-10-29T10:01:00Z")) }
        fake.on("GET", "/branches/b1/me/notifications/n1") { Answer.ok(notice(if (lang.get() == "he") "שונה" else "Moved", "2026-10-29T10:01:00Z")) }
        tab("activity")
        rule.waitUntil(5_000) { exists("inbox-item-n1") }
        rule.onNodeWithTag("inbox-item-n1").performClick()
        rule.waitUntil(5_000) { exists("inbox-detail") && shown("שונה") }
        rule.onNodeWithTag("inbox-back").assertDoesNotExist()
        systemBack()
        rule.waitUntil(5_000) { exists("inbox-item-n1") }
        lang.set("en")
        runBlocking { s.gate.refreshMe() }
        rule.waitUntil(5_000) { exists("inbox-item-n1") }
        rule.onNodeWithTag("inbox-item-n1").performClick()
        rule.waitUntil(5_000) { exists("inbox-detail") }
        rule.waitUntil(5_000) { shown("Moved") }
        assertTrue("the old Hebrew title is gone", !shown("שונה"))
    }

    @Test fun `the inbox row shows read as soon as its detail marked it read`() {
        staff("manager")
        val fake = env!!.fake
        val listTitle = java.util.concurrent.atomic.AtomicReference("Moved")
        fake.on("GET", "/branches/b1/me/activity") { feed(notice(listTitle.get(), null)) }
        fake.on("GET", "/branches/b1/me/notifications/n1", Answer.ok(notice("Moved", null)))
        fake.on("POST", "/branches/b1/me/notifications/n1/read", Answer.ok("""{"id":"n1","read_at":"2026-10-29T10:05:00Z"}"""))
        tab("activity")
        rule.waitUntil(5_000) { exists("inbox-item-n1") }
        fun unread() = rule.onNodeWithTag("inbox-item-n1").fetchSemanticsNode().config[SemanticsProperties.ContentDescription].first().startsWith(hebrew(K.INBOX_UNREAD))
        assertTrue(unread())
        rule.onNodeWithTag("inbox-item-n1").performClick()
        rule.waitUntil(5_000) { fake.requestsTo("POST", "/branches/b1/me/notifications/n1/read").isNotEmpty() }
        // The refresh when the list comes back is still out, and the server's list is stale anyway.
        // The stale copy is told apart by its title, so the test sees the moment it is applied.
        listTitle.set("Moved later")
        val hold = fake.hold("GET", "/branches/b1/me/activity")
        rule.waitForIdle()
        rule.onNodeWithTag("inbox-back").assertDoesNotExist()
        systemBack()
        rule.waitUntil(5_000) { hold.isReached }
        assertTrue("read, before the list refreshes", !unread())
        hold.release()
        // The response was read before the mark (the server's copy is stale): the local mark wins.
        rule.waitUntil(5_000) { rule.onNodeWithTag("inbox-item-n1").fetchSemanticsNode().config[SemanticsProperties.ContentDescription].first().contains("Moved later") }
        assertTrue("still read after the stale response", !unread())
    }

    @Test fun `a fresh install's appearance is the device setting`() {
        staff("manager")
        tab("settings")
        rule.waitUntil(5_000) { exists("theme-system") }
        rule.onNodeWithTag("theme-system").assertIsSelected()
        rule.onNodeWithTag("theme-light").assertIsNotSelected()
    }
}
