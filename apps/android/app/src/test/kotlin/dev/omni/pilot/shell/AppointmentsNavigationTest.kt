package dev.omni.pilot.shell

import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.detail.DetailFixtures
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.member.MemberFixtures.start
import dev.omni.pilot.appointments.staff.StaffFixtures
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.meJson
import dev.omni.pilot.testing.systemBack
import dev.omni.pilot.testing.testDeskTickets
import dev.omni.pilot.testing.testInstallationId
import dev.omni.pilot.ui.Feedback
import java.io.File
import java.time.LocalTime
import java.time.ZonedDateTime
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class AppointmentsNavigationTest {
    @get:Rule val rule = createComposeRule()
    private var env: TestEnv? = null
    private val file = File(System.getProperty("java.io.tmpdir"), "nav-${UUID.randomUUID()}.preferences_pb")

    // The success banner is a process-wide singleton: one left by an earlier test sits over this test's page.
    @Before fun clearFeedback() = Feedback.clear()

    @After fun tearDown() {
        Feedback.clear()
        env?.close()
        file.delete()
    }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    @Test fun `appointments book-self opens self-booking and is not captured by the appointment id route`() {
        val e = TestEnv(SessionStatus.Authenticated("u1")).also { env = it }
        val fake = e.fake
        fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", memberId = "m1")))
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberFixtures.member()))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(MemberFixtures.type())))
        fake.on("GET", "/branches/b1/providers", page(listOf(MemberFixtures.provider())))
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start("2026-11-02T07:00:00.000Z")))))
        val s = AppServices(
            api = fake.api, auth = e.auth, gate = e.gate, prefs = Prefs(PreferenceDataStoreFactory.create(scope = e.scope) { file }),
            pilotBranchId = e.branchId, installationId = testInstallationId, deskTickets = testDeskTickets(), scope = e.scope, clock = { 0L },
        )
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("tab-appointments") }
        rule.onNodeWithTag("tab-appointments").performClick()
        rule.waitUntil(5_000) { exists("book-self") }
        rule.onNodeWithTag("book-self").performClick()
        rule.waitUntil(5_000) { exists("self-booking") }
        // `appointments/{id}` would have drawn the detail placeholder with `book-self` as the id.
        assertTrue(!exists("placeholder"))
        assertEquals(0, rule.onAllNodesWithText(hebrew(K.APPOINTMENTS_DETAIL)).fetchSemanticsNodes().size)
        // The self-booking model asked the server for times: it is the real screen.
        rule.waitUntil(5_000) { fake.requestsTo("GET", "/branches/b1/availability").isNotEmpty() }
    }
    @Test fun `appointments book with day, start and provider opens booking and is not captured by the appointment id route`() {
        val e = TestEnv(SessionStatus.Authenticated("u1")).also { env = it }
        val fake = e.fake
        val today = JerusalemTime.today()
        fun at(h: Int, m: Int) = ZonedDateTime.of(today, LocalTime.of(h, m), JerusalemTime.ZONE).toInstant().toString()
        fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", staff = listOf("manager"), appointmentGrants = true)))
        fake.on("GET", "/branches/b1/providers", page(listOf(StaffFixtures.providerJson("s1", "trainer", "Noa"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(StaffFixtures.typeJson("t1", "trainer_session"))))
        fake.on("GET", "/branches/b1/calendar", page(emptyList()))
        fake.on("GET", "/branches/b1/members", page(emptyList()))
        fake.on(
            "GET", "/branches/b1/availability",
            Answer.ok(
                StaffFixtures.availabilityJson(
                    free = listOf(StaffFixtures.freeJson(at(9, 0), at(12, 0))),
                    starts = listOf(start(at(9, 0)), start(at(9, 30))),
                ),
            ),
        )
        val s = AppServices(
            api = fake.api, auth = e.auth, gate = e.gate, prefs = Prefs(PreferenceDataStoreFactory.create(scope = e.scope) { file }),
            pilotBranchId = e.branchId, installationId = testInstallationId, deskTickets = testDeskTickets(), scope = e.scope, clock = { 0L },
        )
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("tab-appointments") }
        rule.onNodeWithTag("tab-appointments").performClick()
        rule.waitUntil(5_000) { exists("free-w1:0") }
        rule.onNodeWithTag("free-w1:0").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("booking") }
        // `appointments/{id}` would have drawn the detail placeholder with `book` as the id.
        assertTrue(!exists("placeholder"))
        assertEquals(0, rule.onAllNodesWithText(hebrew(K.APPOINTMENTS_DETAIL)).fetchSemanticsNodes().size)
        // The tapped start (an encoded ISO instant in the route) arrives intact: it is the chosen chip.
        rule.waitUntil(5_000) { exists("time-${at(9, 0)}") }
        rule.onNodeWithTag("provider-s1").assertIsSelected()
        rule.onNodeWithTag("strip-day-$today").assertIsSelected()
        rule.onNodeWithTag("time-${at(9, 0)}").assertIsSelected()
    }

    @Test fun `a member's row opens the appointment detail, not a placeholder`() {
        val e = TestEnv(SessionStatus.Authenticated("u1")).also { env = it }
        val fake = e.fake
        fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", memberId = "m1")))
        fake.on("GET", "/branches/b1/appointments", page(listOf(MemberFixtures.appointment("a1"))))
        fake.on("GET", "/branches/b1/appointments/a1", Answer.ok(DetailFixtures.appt(actions = """["cancel"]""")))
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberFixtures.member()))
        val s = AppServices(
            api = fake.api, auth = e.auth, gate = e.gate, prefs = Prefs(PreferenceDataStoreFactory.create(scope = e.scope) { file }),
            pilotBranchId = e.branchId, installationId = testInstallationId, deskTickets = testDeskTickets(), scope = e.scope, clock = { 0L },
        )
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("tab-appointments") }
        rule.onNodeWithTag("tab-appointments").performClick()
        rule.waitUntil(5_000) { exists("appt-row-a1") }
        rule.onNodeWithTag("appt-row-a1").performClick()
        rule.waitUntil(5_000) { exists("appointment-detail") }
        assertTrue(!exists("placeholder"))
        rule.waitUntil(5_000) { exists("appt-title") }
        assertEquals(1, fake.requestsTo("GET", "/branches/b1/appointments/a1").size)
    }

    @Test fun `a staff block opens the detail and its move button opens the move page`() {
        val e = TestEnv(SessionStatus.Authenticated("u1")).also { env = it }
        val fake = e.fake
        val today = JerusalemTime.today()
        fun at(h: Int, m: Int) = ZonedDateTime.of(today, LocalTime.of(h, m), JerusalemTime.ZONE).toInstant().toString()
        fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", staff = listOf("manager"), appointmentGrants = true)))
        fake.on("GET", "/branches/b1/providers", page(listOf(StaffFixtures.providerJson("s1", "trainer", "Noa"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(StaffFixtures.typeJson("t1", "trainer_session"))))
        val appt = DetailFixtures.appt(actions = """["move"]""", startsAt = at(9, 0), endsAt = at(10, 0))
        fake.on("GET", "/branches/b1/calendar", page(listOf(appt)))
        fake.on("GET", "/branches/b1/appointments/a1", Answer.ok(appt))
        fake.on("GET", "/branches/b1/members", page(emptyList()))
        fake.on("GET", "/branches/b1/availability", Answer.ok(StaffFixtures.availabilityJson(emptyList(), emptyList())))
        val s = AppServices(
            api = fake.api, auth = e.auth, gate = e.gate, prefs = Prefs(PreferenceDataStoreFactory.create(scope = e.scope) { file }),
            pilotBranchId = e.branchId, installationId = testInstallationId, deskTickets = testDeskTickets(), scope = e.scope, clock = { 0L },
        )
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("tab-appointments") }
        rule.onNodeWithTag("tab-appointments").performClick()
        rule.waitUntil(5_000) { exists("appt-block-a1") }
        rule.onNodeWithTag("appt-block-a1").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("move-open") }
        assertTrue(!exists("placeholder"))
        rule.onNodeWithTag("move-open").performClick()
        rule.waitUntil(5_000) { exists("move") }
        assertTrue(!exists("placeholder"))
        // The move page asked for times that leave the appointment itself out.
        rule.waitUntil(5_000) { fake.requestsTo("GET", "/branches/b1/availability").any { "exclude_appointment_id=a1" in it.query } }
    }

    private fun services(e: TestEnv) = AppServices(
        api = e.fake.api, auth = e.auth, gate = e.gate, prefs = Prefs(PreferenceDataStoreFactory.create(scope = e.scope) { file }),
        pilotBranchId = e.branchId, installationId = testInstallationId, deskTickets = testDeskTickets(), scope = e.scope, clock = { 0L },
    )

    private fun at(h: Int, m: Int) = ZonedDateTime.of(JerusalemTime.today(), LocalTime.of(h, m), JerusalemTime.ZONE).toInstant().toString()

    @Test fun `booking from free time then returning reads the calendar again and shows the new block`() {
        val e = TestEnv(SessionStatus.Authenticated("u1")).also { env = it }
        val fake = e.fake
        val booked = AtomicBoolean(false)
        val appt = DetailFixtures.appt(actions = """["move"]""", startsAt = at(9, 0), endsAt = at(10, 0))
        fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", staff = listOf("manager"), appointmentGrants = true)))
        fake.on("GET", "/branches/b1/providers", page(listOf(StaffFixtures.providerJson("s1", "trainer", "Noa"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(StaffFixtures.typeJson("t1", "trainer_session"))))
        fake.on("GET", "/branches/b1/calendar") { if (booked.get()) page(listOf(appt)) else page(emptyList()) }
        fake.on("GET", "/branches/b1/members", page(listOf(MemberFixtures.member())))
        fake.on(
            "GET", "/branches/b1/availability",
            Answer.ok(
                StaffFixtures.availabilityJson(
                    free = listOf(StaffFixtures.freeJson(at(9, 0), at(12, 0))),
                    starts = listOf(start(at(9, 0)), start(at(9, 30))),
                ),
            ),
        )
        fake.on("POST", "/branches/b1/appointments") {
            booked.set(true)
            Answer.ok(appt)
        }
        val s = services(e)
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("tab-appointments") }
        rule.onNodeWithTag("tab-appointments").performClick()
        rule.waitUntil(5_000) { exists("free-w1:0") }
        assertTrue(!exists("appt-block-a1"))
        rule.onNodeWithTag("free-w1:0").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("member-m1") }
        rule.onNodeWithTag("member-m1").performClick()
        // The button shows once the tapped time is chosen again after the member's own read of the times.
        rule.waitUntil(5_000) { exists("member-picked") && exists("book-open") }
        rule.onNodeWithTag("book-open").performClick()
        rule.waitUntil(5_000) { exists("book-dialog") }
        rule.onNodeWithTag("book-confirm").performClick()
        rule.waitUntil(5_000) { fake.requestsTo("POST", "/branches/b1/appointments").isNotEmpty() }
        // Back on the calendar, which was not on screen when the booking was made: it reads again and draws the block.
        rule.waitUntil(5_000) { exists("appt-block-a1") }
    }

    @Test fun `cancelling in the detail then going back refreshes the calendar`() {
        val e = TestEnv(SessionStatus.Authenticated("u1")).also { env = it }
        val fake = e.fake
        val cancelled = AtomicBoolean(false)
        val appt = DetailFixtures.appt(actions = """["cancel"]""", startsAt = at(9, 0), endsAt = at(10, 0))
        fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", staff = listOf("manager"), appointmentGrants = true)))
        fake.on("GET", "/branches/b1/providers", page(listOf(StaffFixtures.providerJson("s1", "trainer", "Noa"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(StaffFixtures.typeJson("t1", "trainer_session"))))
        fake.on("GET", "/branches/b1/calendar") { if (cancelled.get()) page(emptyList()) else page(listOf(appt)) }
        fake.on("GET", "/branches/b1/appointments/a1", Answer.ok(appt))
        fake.on("POST", "/branches/b1/appointments/a1/cancel") {
            cancelled.set(true)
            Answer.ok(DetailFixtures.appt(actions = "[]", status = "cancelled", startsAt = at(9, 0), endsAt = at(10, 0)))
        }
        fake.on("GET", "/branches/b1/availability", Answer.ok(StaffFixtures.availabilityJson(emptyList(), emptyList())))
        val s = services(e)
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("tab-appointments") }
        rule.onNodeWithTag("tab-appointments").performClick()
        rule.waitUntil(5_000) { exists("appt-block-a1") }
        rule.onNodeWithTag("appt-block-a1").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("cancel-open") }
        rule.onNodeWithTag("cancel-open").performClick()
        rule.waitUntil(5_000) { exists("cancel-dialog") }
        rule.onNodeWithTag("cancel-reason").performTextInput("sick")
        rule.onNodeWithTag("cancel-confirm").performClick()
        rule.waitUntil(5_000) { fake.requestsTo("POST", "/branches/b1/appointments/a1/cancel").isNotEmpty() }
        rule.waitUntil(5_000) { !exists("cancel-dialog") }
        rule.onNodeWithTag("appt-back").assertDoesNotExist()
        rule.systemBack()
        rule.waitUntil(5_000) { exists("staff-calendar") }
        rule.waitUntil(5_000) { !exists("appt-block-a1") }
    }

    @Test fun `a role switch with BOOK on the stack sends nothing as the old role`() {
        val e = TestEnv(SessionStatus.Authenticated("u1")).also { env = it }
        val fake = e.fake
        fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", staff = listOf("manager", "trainer"), appointmentGrants = true)))
        fake.on("GET", "/branches/b1/me/card", Answer.ok(StaffFixtures.cardOk))
        fake.on("GET", "/branches/b1/providers", page(listOf(StaffFixtures.providerJson("s1", "trainer", "Noa"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(StaffFixtures.typeJson("t1", "trainer_session"))))
        fake.on("GET", "/branches/b1/calendar", page(emptyList()))
        fake.on("GET", "/branches/b1/members", page(emptyList()))
        fake.on(
            "GET", "/branches/b1/availability",
            Answer.ok(
                StaffFixtures.availabilityJson(
                    free = listOf(StaffFixtures.freeJson(at(9, 0), at(12, 0))),
                    starts = listOf(start(at(9, 0)), start(at(9, 30))),
                ),
            ),
        )
        val s = services(e)
        runBlocking { s.prefs.setActingRole(ActingRole.manager) }
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("tab-appointments") }
        rule.onNodeWithTag("tab-appointments").performClick()
        rule.waitUntil(5_000) { exists("free-w1:0") }
        rule.onNodeWithTag("free-w1:0").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("booking") }
        // The manager's booking page stays on the Appointments tab's stack while the account switches to the trainer.
        rule.onNodeWithTag("tab-account").performClick()
        rule.waitUntil(5_000) { exists("sign-out") }
        runBlocking { s.prefs.setActingRole(ActingRole.trainer) }
        rule.waitForIdle()
        val before = fake.requests.size
        rule.onNodeWithTag("tab-appointments").performClick()
        rule.waitUntil(5_000) { exists("staff-calendar") || exists("booking") }
        rule.waitForIdle()
        assertTrue("the booking page of the old role is gone", !exists("booking"))
        val asManager = fake.requests.drop(before).filter { it.headers["x-acting-role"] == "manager" }
        assertTrue(asManager.joinToString { it.route }, asManager.isEmpty())
    }

    private fun staffEnv(vararg roles: String): Pair<TestEnv, AppServices> {
        val e = TestEnv(SessionStatus.Authenticated("u1")).also { env = it }
        val fake = e.fake
        fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", staff = roles.toList(), appointmentGrants = true)))
        fake.on("GET", "/branches/b1/me/card", Answer.ok(StaffFixtures.cardOk))
        fake.on("GET", "/branches/b1/providers", page(listOf(StaffFixtures.providerJson("s1", "trainer", "Noa"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(StaffFixtures.typeJson("t1", "trainer_session"))))
        fake.on("GET", "/branches/b1/calendar", page(emptyList()))
        fake.on("GET", "/branches/b1/members", page(listOf(MemberFixtures.member())))
        return e to services(e)
    }

    @Test fun `the Members card on Home opens the list`() {
        val (_, s) = staffEnv("manager")
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("home-members") }
        rule.onNodeWithTag("home-members").performClick()
        rule.waitUntil(5_000) { exists("members") }
    }

    private fun membersCardOpensList(role: String, acting: ActingRole) {
        val (_, s) = staffEnv(role)
        runBlocking { s.prefs.setActingRole(acting) }
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("home-members") }
        rule.onNodeWithTag("home-members").performClick()
        rule.waitUntil(5_000) { exists("members") }
    }

    @Test fun `the Members card on Home opens the list for a trainer`() = membersCardOpensList("trainer", ActingRole.trainer)

    @Test fun `the Members card on Home opens the list for a receptionist`() = membersCardOpensList("receptionist", ActingRole.receptionist)

    @Test fun `Account opens the colours screen and the Account tab stays selected`() {
        val e = TestEnv(SessionStatus.Authenticated("u1")).also { env = it }
        e.fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", memberId = "m1")))
        e.fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        e.fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberFixtures.member()))
        e.fake.on(
            "GET", "/me/colours",
            Answer.ok("""{"types":[{"appointment_type_id":"t1","kind":"trainer_session","name_he":"x","name_en":"Session","colour":{"key":"blue","source":"default"}}]}"""),
        )
        val s = services(e)
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("tab-account") }
        rule.onNodeWithTag("tab-account").performClick()
        rule.waitUntil(5_000) { exists("colours-link") }
        rule.onNodeWithTag("colours-link").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("appointment-colours") }
        rule.waitUntil(5_000) { exists("type-colour-t1") }
        rule.onNodeWithTag("tab-account").assertIsSelected()
        rule.onNodeWithTag("colours-back").assertDoesNotExist()
        rule.systemBack()
        rule.waitUntil(5_000) { exists("colours-link") }
    }

    @Test fun `the colours screen survives a switch of the acting role`() {
        val (e, s) = staffEnv("manager", "trainer")
        e.fake.on(
            "GET", "/me/colours",
            Answer.ok("""{"types":[{"appointment_type_id":"t1","kind":"trainer_session","name_he":"x","name_en":"Session","colour":{"key":"blue","source":"default"}}]}"""),
        )
        runBlocking { s.prefs.setActingRole(ActingRole.manager) }
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("tab-account") }
        rule.onNodeWithTag("tab-account").performClick()
        rule.waitUntil(5_000) { exists("colours-link") }
        rule.onNodeWithTag("colours-link").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("appointment-colours") }
        runBlocking { s.prefs.setActingRole(ActingRole.trainer) }
        // Wait until the shell acts as the trainer (the Appointments tab asks for the calendar as one), then come back:
        // the colours page must have outlived that change, not merely be there before it took effect.
        rule.onNodeWithTag("tab-appointments").performClick()
        rule.waitUntil(5_000) {
            e.fake.requests.any { it.path == "/branches/b1/calendar" && it.headers["x-acting-role"] == "trainer" }
        }
        rule.onNodeWithTag("tab-account").performClick()
        rule.waitUntil(5_000) { exists("appointment-colours") }
        assertTrue("the colours page is still open", exists("appointment-colours"))
    }

    @Test fun `a member has no Members card on Home`() {
        val e = TestEnv(SessionStatus.Authenticated("u1")).also { env = it }
        e.fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", memberId = "m1")))
        e.fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        e.fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberFixtures.member()))
        val s = services(e)
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("tab-appointments") }
        rule.waitUntil(5_000) { exists("next-appointment") || exists("home-empty") }
        assertTrue(!exists("home-members"))
        rule.onNodeWithTag("tab-appointments").performClick()
        rule.waitUntil(5_000) { exists("book-self") }
        assertTrue(!exists("members-open"))
    }

    @Test fun `members opens the list, not an appointment`() {
        val (e, s) = staffEnv("manager")
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("home-members") }
        rule.onNodeWithTag("home-members").performClick()
        rule.waitUntil(5_000) { exists("members") }
        assertTrue(!exists("placeholder"))
        assertTrue(e.fake.requestsTo("GET", "/branches/b1/appointments/members").isEmpty())
    }

    private fun openMemberPage(s: AppServices) {
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("home-members") }
        rule.onNodeWithTag("home-members").performClick()
        rule.waitUntil(5_000) { exists("member-m1") }
        rule.onNodeWithTag("member-m1").performClick()
        rule.waitUntil(5_000) { exists("member-page") }
    }

    @Test fun `a staff detail name opens the member page`() {
        val (e, s) = staffEnv("manager")
        val appt = DetailFixtures.appt(actions = "[]", startsAt = at(9, 0), endsAt = at(10, 0))
        e.fake.on("GET", "/branches/b1/calendar", page(listOf(appt)))
        e.fake.on("GET", "/branches/b1/appointments/a1", Answer.ok(appt))
        e.fake.on("GET", "/branches/b1/availability", Answer.ok(StaffFixtures.availabilityJson(emptyList(), emptyList())))
        runBlocking { s.prefs.setActingRole(ActingRole.manager) }
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("tab-appointments") }
        rule.onNodeWithTag("tab-appointments").performClick()
        rule.waitUntil(5_000) { exists("appt-block-a1") }
        rule.onNodeWithTag("appt-block-a1").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("appt-member-link") }
        rule.onNodeWithTag("appt-member-link").performClick()
        rule.waitUntil(5_000) { exists("member-page") }
    }

    @Test fun `a role switch leaves the member page`() {
        val (_, s) = staffEnv("manager", "trainer")
        runBlocking { s.prefs.setActingRole(ActingRole.manager) }
        openMemberPage(s)
        rule.onNodeWithTag("tab-account").performClick()
        rule.waitUntil(5_000) { exists("sign-out") }
        runBlocking { s.prefs.setActingRole(ActingRole.trainer) }
        rule.waitForIdle()
        rule.onNodeWithTag("tab-home").performClick()
        rule.waitUntil(5_000) { exists("home") || exists("member-page") }
        rule.waitForIdle()
        assertTrue(!exists("member-page"))
        assertTrue(exists("home"))
    }

    private fun openHandoff(e: TestEnv, s: AppServices) {
        val appt = DetailFixtures.appt(actions = """["move"]""", startsAt = at(9, 0), endsAt = at(10, 0))
        e.fake.on("GET", "/branches/b1/calendar", page(listOf(appt)))
        e.fake.on("GET", "/branches/b1/appointments/a1", Answer.ok(appt))
        e.fake.on("GET", "/branches/b1/availability", Answer.ok(StaffFixtures.availabilityJson(emptyList(), emptyList())))
        runBlocking { s.prefs.setActingRole(ActingRole.manager) }
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("tab-appointments") }
        rule.onNodeWithTag("tab-appointments").performClick()
        rule.waitUntil(5_000) { exists("appt-block-a1") }
        rule.onNodeWithTag("appt-block-a1").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("handoff-open") }
        rule.onNodeWithTag("handoff-open").performClick()
        rule.waitUntil(5_000) { exists("handoff") }
    }

    @Test fun `handoff opens the hand-off route, not an appointment called handoff`() {
        val (e, s) = staffEnv("manager")
        openHandoff(e, s)
        assertTrue(!exists("placeholder"))
        assertTrue(!exists("appointment-detail"))
        assertTrue("the hand-off mode, not the time move", !exists("move"))
        assertTrue(exists("handoff-open"))
        assertTrue(e.fake.requestsTo("GET", "/branches/b1/appointments/handoff").isEmpty())
    }

    @Test fun `a role switch leaves the hand-off screen`() {
        val (e, s) = staffEnv("manager", "trainer")
        openHandoff(e, s)
        rule.onNodeWithTag("tab-account").performClick()
        rule.waitUntil(5_000) { exists("sign-out") }
        runBlocking { s.prefs.setActingRole(ActingRole.trainer) }
        rule.waitForIdle()
        rule.onNodeWithTag("tab-appointments").performClick()
        rule.waitUntil(5_000) { exists("staff-calendar") || exists("handoff") }
        rule.waitForIdle()
        assertTrue(!exists("handoff"))
        assertTrue(exists("staff-calendar"))
    }

    private fun memberModels(s: AppServices) = s.retainedKeys().filter { ":memberPage:" in it }

    @Test fun `a role switch releases the member page model of the saved Home stack at the switch`() {
        val (_, s) = staffEnv("manager", "trainer")
        runBlocking { s.prefs.setActingRole(ActingRole.manager) }
        openMemberPage(s)
        assertEquals(memberModels(s).toString(), 1, memberModels(s).size)
        rule.onNodeWithTag("tab-account").performClick()
        rule.waitUntil(5_000) { exists("sign-out") }
        // The page is only saved now, so it keeps its model.
        assertEquals("a saved entry keeps its model", 1, memberModels(s).size)
        runBlocking { s.prefs.setActingRole(ActingRole.trainer) }
        // The saved stack is cleared for good, and its models go at the switch, while the Account tab is still on show.
        rule.waitUntil(5_000) { memberModels(s).isEmpty() }
        assertTrue("the Account tab stays on show", exists("sign-out"))
        rule.onNodeWithTag("tab-home").performClick()
        rule.waitUntil(5_000) { exists("home") && !exists("member-page") }
    }

    @Test fun `after a role switch that cleared Home's saved pages, Back on Account still goes to Home`() {
        val (_, s) = staffEnv("manager", "trainer")
        runBlocking { s.prefs.setActingRole(ActingRole.manager) }
        openMemberPage(s)
        rule.onNodeWithTag("tab-account").performClick()
        rule.waitUntil(5_000) { exists("sign-out") }
        runBlocking { s.prefs.setActingRole(ActingRole.trainer) }
        rule.waitUntil(5_000) { memberModels(s).isEmpty() }
        rule.waitForIdle()
        assertTrue("the Account tab stays on show", exists("sign-out"))
        // Home is still under the tab on show, as before the switch, so Back leaves Account for Home, not the app.
        rule.systemBack()
        rule.waitUntil(5_000) { exists("home") && !exists("member-page") }
        rule.onNodeWithTag("tab-home").assertIsSelected()
    }

    @Test fun `a role switch released while the member page is on show drops its model too`() {
        val (_, s) = staffEnv("manager", "trainer")
        runBlocking { s.prefs.setActingRole(ActingRole.manager) }
        openMemberPage(s)
        assertEquals(memberModels(s).toString(), 1, memberModels(s).size)
        runBlocking { s.prefs.setActingRole(ActingRole.trainer) }
        rule.waitUntil(5_000) { exists("home") && !exists("member-page") }
        rule.waitUntil(5_000) { memberModels(s).isEmpty() }
    }
}
