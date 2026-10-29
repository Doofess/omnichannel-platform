package dev.omni.pilot.shell

import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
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
import java.io.File
import java.time.LocalTime
import java.time.ZonedDateTime
import java.util.UUID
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
class AppointmentsNavigationTest {
    @get:Rule val rule = createComposeRule()
    private var env: TestEnv? = null
    private val file = File(System.getProperty("java.io.tmpdir"), "nav-${UUID.randomUUID()}.preferences_pb")

    @After fun tearDown() {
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
            pilotBranchId = e.branchId, googleClientId = "", scope = e.scope, clock = { 0L },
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
        fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", staff = listOf("manager"))))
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
            pilotBranchId = e.branchId, googleClientId = "", scope = e.scope, clock = { 0L },
        )
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("tab-appointments") }
        rule.onNodeWithTag("tab-appointments").performClick()
        rule.waitUntil(5_000) { exists("free-w1:0") }
        rule.onNodeWithTag("free-w1:0").performClick()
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
            pilotBranchId = e.branchId, googleClientId = "", scope = e.scope, clock = { 0L },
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
        fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", staff = listOf("manager"))))
        fake.on("GET", "/branches/b1/providers", page(listOf(StaffFixtures.providerJson("s1", "trainer", "Noa"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(StaffFixtures.typeJson("t1", "trainer_session"))))
        val appt = DetailFixtures.appt(actions = """["move"]""", startsAt = at(9, 0), endsAt = at(10, 0))
        fake.on("GET", "/branches/b1/calendar", page(listOf(appt)))
        fake.on("GET", "/branches/b1/appointments/a1", Answer.ok(appt))
        fake.on("GET", "/branches/b1/members", page(emptyList()))
        fake.on("GET", "/branches/b1/availability", Answer.ok(StaffFixtures.availabilityJson(emptyList(), emptyList())))
        val s = AppServices(
            api = fake.api, auth = e.auth, gate = e.gate, prefs = Prefs(PreferenceDataStoreFactory.create(scope = e.scope) { file }),
            pilotBranchId = e.branchId, googleClientId = "", scope = e.scope, clock = { 0L },
        )
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("tab-appointments") }
        rule.onNodeWithTag("tab-appointments").performClick()
        rule.waitUntil(5_000) { exists("appt-block-a1") }
        rule.onNodeWithTag("appt-block-a1").performClick()
        rule.waitUntil(5_000) { exists("move-open") }
        assertTrue(!exists("placeholder"))
        rule.onNodeWithTag("move-open").performClick()
        rule.waitUntil(5_000) { exists("move") }
        assertTrue(!exists("placeholder"))
        // The move page asked for times that leave the appointment itself out.
        rule.waitUntil(5_000) { fake.requestsTo("GET", "/branches/b1/availability").any { "exclude_appointment_id=a1" in it.query } }
    }
}
