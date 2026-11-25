package dev.omni.pilot.inbox

import android.content.Intent
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import dev.omni.pilot.appointments.detail.DetailFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.shell.AppRoot
import dev.omni.pilot.shell.AppServices
import dev.omni.pilot.shell.Prefs
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.meJson
import java.io.File
import java.util.UUID
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import dev.omni.pilot.testing.testDeskTickets
import dev.omni.pilot.testing.testInstallationId

@RunWith(RobolectricTestRunner::class)
class NotificationTapTest {
    @get:Rule val rule = createComposeRule()
    private var env: TestEnv? = null
    private val file = File(System.getProperty("java.io.tmpdir"), "tap-${UUID.randomUUID()}.preferences_pb")
    private val read1 = "/branches/b1/me/notifications/n1/read"

    @After fun tearDown() {
        env?.close()
        file.delete()
    }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun services(staff: List<String> = emptyList()): AppServices {
        val e = TestEnv(SessionStatus.Authenticated("u1")).also { env = it }
        e.fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", memberId = "m1", staff = staff)))
        e.fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        return AppServices(
            api = e.fake.api, auth = e.auth, gate = e.gate, prefs = Prefs(PreferenceDataStoreFactory.create(scope = e.scope) { file }),
            pilotBranchId = e.branchId, installationId = testInstallationId, deskTickets = testDeskTickets(), scope = e.scope, clock = { 0L },
        )
    }

    @Test fun `the intent extras carry the target kind and id of the push`() {
        val intent = Intent().putExtra("notification_id", "n1").putExtra("branch_id", "b1")
            .putExtra("target_kind", "appointment").putExtra("target_id", "a1")
        assertEquals(NotificationTap("n1", "b1", "appointment", "a1"), NotificationTap.from(intent))
        // A push from before the target keys existed still opens the inbox item.
        val old = NotificationTap.from(Intent().putExtra("notification_id", "n1"))
        assertEquals(NotificationTap("n1", null, null, null), old)
        assertNull(old?.appointmentId)
        assertEquals("a1", NotificationTap("n1", "b1", "appointment", "a1").appointmentId)
        assertNull(NotificationTap("n1", "b1", "member", "m1").appointmentId)
        assertNull(NotificationTap("n1", "b1", "appointment", " ").appointmentId)
    }

    @Test fun `a tour push marks the notification read and opens the tour`() = runBlocking {
        val calls = mutableListOf<String>()
        val tap = NotificationTap("n1", "b1", "tour", "t1")
        assertEquals("t1", tap.tourId)
        assertEquals(null, tap.appointmentId)
        routeTap(
            tap,
            markRead = { calls += "read:$it" },
            openAppointment = { calls += "appointment:$it" },
            openRequest = { calls += "request:$it" },
            openInbox = { calls += "inbox:$it" },
            openTour = { calls += "tour:$it" },
        )
        assertEquals(listOf("read:n1", "tour:t1"), calls)
    }

    @Test fun `an appointment push still opens the appointment`() = runBlocking {
        val calls = mutableListOf<String>()
        routeTap(
            NotificationTap("n1", "b1", "appointment", "a1"),
            markRead = {}, openAppointment = { calls += "appointment:$it" }, openRequest = {}, openInbox = {}, openTour = { calls += "tour:$it" },
        )
        assertEquals(listOf("appointment:a1"), calls)
    }

    @Test fun `push data with an appointment target opens the appointment after the read`() = runBlocking {
        val calls = mutableListOf<String>()
        routeTap(
            NotificationTap("n1", "b1", "appointment", "a1"),
            markRead = { calls += "read:$it" },
            openAppointment = { calls += "appointment:$it" },
            openRequest = { calls += "request:$it" },
            openInbox = { calls += "inbox:$it" },
        )
        assertEquals(listOf("read:n1", "appointment:a1"), calls)
    }

    @Test fun `other targets keep opening the inbox item, which marks itself read`() = runBlocking {
        val calls = mutableListOf<String>()
        val taps = listOf(NotificationTap("n1", "b1", "member", "m1"), NotificationTap("n1", "b1"), NotificationTap("n1", "b1", "appointment", null))
        for (tap in taps) {
            routeTap(tap, markRead = { calls += "read:$it" }, openAppointment = { calls += "appointment:$it" }, openRequest = { calls += "request:$it" }, openInbox = { calls += "inbox:$it" })
        }
        assertEquals(listOf("inbox:n1", "inbox:n1", "inbox:n1"), calls)
    }

    @Test fun `a push about a staff person opens its inbox item and nothing else`() = runBlocking {
        val calls = mutableListOf<String>()
        val tap = NotificationTap("n1", "b1", "staff", "s1")
        assertNull(tap.appointmentId)
        assertNull(tap.requestId)
        assertNull(tap.tourId)
        routeTap(
            tap, markRead = { calls += "read:$it" }, openAppointment = { calls += "appointment:$it" }, openRequest = { calls += "request:$it" },
            openInbox = { calls += "inbox:$it" }, openTour = { calls += "tour:$it" },
        )
        assertEquals(listOf("inbox:n1"), calls)
    }

    @Test fun `a read that fails still opens the appointment`() = runBlocking {
        val calls = mutableListOf<String>()
        routeTap(
            NotificationTap("n1", "b1", "appointment", "a1"),
            markRead = { error("offline") },
            openAppointment = { calls += "appointment:$it" },
            openRequest = { calls += "request:$it" },
            openInbox = { calls += "inbox:$it" },
        )
        assertEquals(listOf("appointment:a1"), calls)
    }

    @Test fun `a cold-start tap marks the notification read and then opens the appointment`() {
        val s = services()
        val fake = env!!.fake
        fake.on("POST", read1, Answer.ok("""{"id":"n1","read_at":"2026-10-29T10:05:00Z"}"""))
        fake.on("GET", DetailFixtures.PATH, Answer.ok(DetailFixtures.appt(actions = """["cancel"]""")))
        s.pendingTap.value = NotificationTap("n1", "b1", "appointment", "a1")
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("appt-title") }
        assertEquals(null, s.pendingTap.value)
        val routes = fake.routes
        assertTrue(routes.indexOf("POST $read1") in 0 until routes.indexOf("GET ${DetailFixtures.PATH}"))
        assertEquals(0, fake.requestsTo("GET", "/branches/b1/me/notifications/n1").size)
    }

    @Test fun `a tap while the app is open opens the appointment too`() {
        val s = services()
        val fake = env!!.fake
        fake.on("POST", "/branches/b1/me/notifications/n2/read", Answer.ok("""{"id":"n2","read_at":"2026-10-29T10:05:00Z"}"""))
        fake.on("GET", DetailFixtures.PATH, Answer.ok(DetailFixtures.appt(actions = """["cancel"]""")))
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("tab-home") }
        s.pendingTap.value = NotificationTap("n2", "b1", "appointment", "a1")
        rule.waitUntil(5_000) { exists("appt-title") }
        assertEquals(null, s.pendingTap.value)
    }

    // Review Focus name: "a tap for an appointment the account cannot read shows inbox.gone" (a dot is illegal in a JVM method name).
    @Test fun `a tap for an appointment the account cannot read shows inbox_gone`() {
        val s = services()
        val fake = env!!.fake
        fake.on("POST", read1, Answer.ok("""{"id":"n1","read_at":"2026-10-29T10:05:00Z"}"""))
        fake.on("GET", DetailFixtures.PATH, Answer.problem(404, "NOT_FOUND"))
        s.pendingTap.value = NotificationTap("n1", "b1", "appointment", "a1")
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("appt-gone") }
        assertEquals(1, fake.requestsTo("POST", read1).size)
    }

    @Test fun `a request push marks the notification read and opens the request, not the inbox`() = runBlocking {
        val calls = mutableListOf<String>()
        routeTap(
            NotificationTap("n1", "b1", "credit_request", "r1"),
            markRead = { calls += "read:$it" },
            openAppointment = { calls += "appointment:$it" },
            openRequest = { calls += "request:$it" },
            openInbox = { calls += "inbox:$it" },
        )
        assertEquals(listOf("read:n1", "request:r1"), calls)
    }

    @Test fun `a read that fails still opens the request`() = runBlocking {
        val calls = mutableListOf<String>()
        routeTap(
            NotificationTap("n1", "b1", "credit_request", "r1"),
            markRead = { error("offline") },
            openAppointment = { calls += "appointment:$it" },
            openRequest = { calls += "request:$it" },
            openInbox = { calls += "inbox:$it" },
        )
        assertEquals(listOf("request:r1"), calls)
    }

    @Test fun `a request push without a target id falls back to the inbox item`() = runBlocking {
        val calls = mutableListOf<String>()
        for (blank in listOf(null, " ")) {
            routeTap(
                NotificationTap("n1", "b1", "credit_request", blank),
                markRead = { calls += "read:$it" },
                openAppointment = { calls += "appointment:$it" },
                openRequest = { calls += "request:$it" },
                openInbox = { calls += "inbox:$it" },
            )
        }
        assertEquals(listOf("inbox:n1", "inbox:n1"), calls)
        assertEquals("r1", NotificationTap("n1", "b1", "credit_request", "r1").requestId)
        assertNull(NotificationTap("n1", "b1", "appointment", "a1").requestId)
    }

    @Test fun `a cold-start request tap marks the notification read and opens the request for staff`() {
        val s = services(staff = listOf("manager"))
        val fake = env!!.fake
        fake.on("POST", read1, Answer.ok("""{"id":"n1","read_at":"2026-10-29T10:05:00Z"}"""))
        fake.on("GET", "/branches/b1/credit-requests/r1", Answer.ok(dev.omni.pilot.requests.RequestFixtures.json(id = "r1", state = "approved", decidedBy = "Maya")))
        s.pendingTap.value = NotificationTap("n1", "b1", "credit_request", "r1")
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("request-screen") && exists("request-card") }
        assertEquals(null, s.pendingTap.value)
        val routes = fake.routes
        assertTrue(routes.indexOf("POST $read1") in 0 until routes.indexOf("GET /branches/b1/credit-requests/r1"))
        assertEquals(0, fake.requestsTo("GET", "/branches/b1/me/notifications/n1").size)
    }

    // ---- Task 7: a tap for another branch ----

    private fun option(id: String, state: dev.omni.pilot.gate.BranchOptionState) =
        dev.omni.pilot.gate.BranchOption(id, null, null, listOf(dev.omni.pilot.api.ActingRole.member), state)

    private val tapOptions = listOf(
        option("b1", dev.omni.pilot.gate.BranchOptionState.Usable),
        option("b2", dev.omni.pilot.gate.BranchOptionState.Usable),
        option("b3", dev.omni.pilot.gate.BranchOptionState.SignedOut),
        option("b4", dev.omni.pilot.gate.BranchOptionState.AccessOff),
    )

    @Test fun `a tap for another usable branch switches first`() {
        assertEquals(TapBranch.SwitchTo("b2"), tapBranchAction(NotificationTap("n1", "b2", "appointment", "a1"), "b1", tapOptions))
        // Once the shell is on that branch the same tap opens here.
        assertEquals(TapBranch.Here, tapBranchAction(NotificationTap("n1", "b2", "appointment", "a1"), "b2", tapOptions))
    }

    @Test fun `a tap without a branch opens here`() {
        assertEquals(TapBranch.Here, tapBranchAction(NotificationTap("n1", null), "b1", tapOptions))
        assertEquals(TapBranch.Here, tapBranchAction(NotificationTap("n1", "b1", "appointment", "a1"), "b1", tapOptions))
        // A branch that is not listed at all opens here too.
        assertEquals(TapBranch.Here, tapBranchAction(NotificationTap("n1", "elsewhere", "appointment", "a1"), "b1", tapOptions))
    }

    @Test fun `a tap for a signed-out branch opens here and is consumed once`() {
        val e = TestEnv(SessionStatus.Authenticated("u1")).also { env = it }
        e.memory.preload("a1", "b1")
        e.fake.on("GET", "/me", Answer.ok(dev.omni.pilot.testing.meJsonBranches(dev.omni.pilot.testing.branchJson("b1"), dev.omni.pilot.testing.branchJson("b3", signedOut = true))))
        e.fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        e.fake.on("POST", read1, Answer.ok("""{"id":"n1","read_at":"2026-10-29T10:05:00Z"}"""))
        e.fake.on("GET", DetailFixtures.PATH, Answer.ok(DetailFixtures.appt(actions = """["cancel"]""")))
        val s = AppServices(
            api = e.fake.api, auth = e.auth, gate = e.gate, prefs = Prefs(PreferenceDataStoreFactory.create(scope = e.scope) { file }),
            pilotBranchId = e.branchId, installationId = testInstallationId, deskTickets = testDeskTickets(), scope = e.scope, clock = { 0L },
        )
        assertEquals(TapBranch.Here, tapBranchAction(NotificationTap("n1", "b3", "appointment", "a1"), "b1", tapOptions))
        s.pendingTap.value = NotificationTap("n1", "b3", "appointment", "a1")
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("appt-title") }
        // Used once, here: no switch, no loop, one read.
        assertEquals(null, s.pendingTap.value)
        assertEquals("b1", s.gate.state.value.branchId)
        // A switch would have written the other branch as the last used; the stored b1 stays untouched.
        assertEquals(emptyList<String>(), e.memory.writes)
        assertEquals(1, e.fake.requestsTo("POST", read1).size)
        assertTrue(e.fake.routes.none { "/branches/b3/" in it })
    }
}
