package dev.omni.pilot.shell

import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.detail.DetailFixtures
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.member.MemberFixtures.start
import dev.omni.pilot.appointments.staff.StaffFixtures
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.members.MemberPageFixtures
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.meJson
import dev.omni.pilot.ui.Feedback
import java.io.File
import java.time.LocalTime
import java.time.ZonedDateTime
import java.util.UUID
import kotlinx.coroutines.runBlocking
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

    private fun staff(vararg roles: String): AppServices {
        val e = TestEnv(SessionStatus.Authenticated("u1")).also { env = it }
        val fake = e.fake
        val appt = DetailFixtures.appt(actions = """["move"]""", startsAt = at(9, 0), endsAt = at(10, 0))
        fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", staff = roles.toList())))
        fake.on("GET", "/branches/b1/me/card", Answer.ok(StaffFixtures.cardOk))
        fake.on("GET", "/branches/b1/providers", page(listOf(StaffFixtures.providerJson("s1", "trainer", "Noa"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(StaffFixtures.typeJson("t1", "trainer_session"))))
        fake.on("GET", "/branches/b1/calendar", page(listOf(appt)))
        fake.on("GET", "/branches/b1/appointments/a1", Answer.ok(appt))
        fake.on("GET", "/branches/b1/members", page(listOf(MemberFixtures.member())))
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberPageFixtures.json()))
        fake.on("GET", "/branches/b1/members/m1/packages", page(emptyList()))
        fake.on("GET", "/branches/b1/appointments", page(listOf(MemberFixtures.appointment("a1"))))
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
            pilotBranchId = e.branchId, googleClientId = "", scope = e.scope, clock = { 0L },
        )
        runBlocking { s.prefs.setActingRole(ActingRole.manager) }
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { exists("tab-appointments") }
        return s
    }

    // A touch click lands under the glass bar for a row scrolled to the bottom edge; the action does not.
    private fun tap(tag: String) {
        rule.onNodeWithTag(tag).performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
    }

    private fun tab(name: String) = rule.onNodeWithTag("tab-$name").performClick()

    private fun openMemberPage() {
        tab("appointments")
        rule.waitUntil(5_000) { exists("members-open") }
        rule.onNodeWithTag("members-open").performClick()
        rule.waitUntil(5_000) { exists("member-m1") }
        rule.onNodeWithTag("member-m1").performClick()
        rule.waitUntil(5_000) { exists("member-book") }
    }

    @Test fun `switching tabs keeps the stack, tapping the active tab pops to root`() {
        staff("manager")
        // Appointments: calendar -> members list.
        tab("appointments")
        rule.waitUntil(5_000) { exists("members-open") }
        rule.onNodeWithTag("members-open").performClick()
        rule.waitUntil(5_000) { exists("members") }
        tab("account")
        rule.waitUntil(5_000) { exists("colours-link") }
        tab("appointments")
        rule.waitUntil(5_000) { exists("members") }
        assertTrue("another tab keeps the stack", !exists("staff-calendar"))
        tab("appointments")
        rule.waitUntil(5_000) { exists("staff-calendar") }
        assertTrue("the active tab's tap pops to its root", !exists("members"))
        // Account: root -> colours.
        tab("account")
        rule.waitUntil(5_000) { exists("colours-link") }
        rule.onNodeWithTag("colours-link").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("appointment-colours") }
        tab("appointments")
        rule.waitUntil(5_000) { exists("staff-calendar") }
        tab("account")
        rule.waitUntil(5_000) { exists("appointment-colours") }
        tab("account")
        rule.waitUntil(5_000) { exists("colours-link") }
        assertTrue(!exists("appointment-colours"))
    }

    @Test fun `tapping the active Inbox tab pops the open notice to the list`() {
        staff("manager")
        val item = """{"id":"n1","kind":"appointment","title":"Moved","body":"Now","target":{"kind":"appointment","id":"a1"},""" +
            """"created_at":"2026-10-29T10:00:00Z","read_at":"2026-10-29T10:01:00Z"}"""
        env!!.fake.on(
            "GET", "/branches/b1/me/notifications",
            Answer.Reply(200, """{"data":[$item],"page":{"next_cursor":null,"has_more":false,"as_of":"2026-10-29T10:00:00Z"},"request_id":"r"}"""),
        )
        env!!.fake.on("GET", "/branches/b1/me/notifications/n1", Answer.ok(item))
        tab("inbox")
        rule.waitUntil(5_000) { exists("inbox-item-n1") }
        rule.onNodeWithTag("inbox-item-n1").performClick()
        rule.waitUntil(5_000) { exists("inbox-detail") }
        tab("inbox")
        rule.waitUntil(5_000) { exists("inbox-list") }
        assertTrue(!exists("inbox-detail"))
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

    @Test fun `system back from the booking form returns to the member page that opened it`() {
        staff("manager")
        openMemberPage()
        tap("member-book")
        rule.waitUntil(5_000) { exists("booking") }
        systemBack()
        rule.waitUntil(5_000) { exists("member-page") }
        assertTrue(!exists("booking"))
    }

    @Test fun `in-app back from a detail opened from a member page returns to that member page`() {
        staff("manager")
        openMemberPage()
        tap("appt-row-a1")
        rule.waitUntil(5_000) { exists("appointment-detail") }
        rule.onNodeWithTag("appt-back").performClick()
        rule.waitUntil(5_000) { exists("member-page") }
        assertTrue("not the members list", !exists("members"))
    }

    @Test fun `a popped member page releases its retained model`() {
        val s = staff("manager")
        fun memberModels() = s.retainedKeys().filter { ":memberPage:" in it }
        openMemberPage()
        assertTrue(memberModels().toString(), memberModels().size == 1)
        // Only saved by a tab switch: the model stays.
        tab("account")
        rule.waitUntil(5_000) { exists("colours-link") }
        rule.waitForIdle()
        assertTrue("a saved entry keeps its model", memberModels().size == 1)
        tab("appointments")
        rule.waitUntil(5_000) { exists("member-book") }
        systemBack()
        rule.waitUntil(5_000) { exists("members") }
        rule.waitForIdle()
        assertTrue("a popped entry releases its model: ${memberModels()}", memberModels().isEmpty())
    }

    @Test fun `back targets survive a visit to another tab`() {
        staff("manager")
        openMemberPage()
        tab("account")
        rule.waitUntil(5_000) { exists("colours-link") }
        tab("appointments")
        rule.waitUntil(5_000) { exists("member-book") }
        tap("member-book")
        rule.waitUntil(5_000) { exists("booking") }
        systemBack()
        rule.waitUntil(5_000) { exists("member-page") }
        tap("appt-row-a1")
        rule.waitUntil(5_000) { exists("appointment-detail") }
        rule.onNodeWithTag("appt-back").performClick()
        rule.waitUntil(5_000) { exists("member-page") }
        systemBack()
        rule.waitUntil(5_000) { exists("members") }
    }

    @Test fun `back targets from a detail opened on Home and its member link`() {
        staff("manager")
        // Home shows today's appointment; open it, then its member, then book.
        rule.waitUntil(5_000) { exists("home") || exists("home-appt-a1") || exists("appt-row-a1") }
        rule.onNodeWithTag("tab-appointments").performClick()
        rule.waitUntil(5_000) { exists("appt-block-a1") }
        tap("appt-block-a1")
        rule.waitUntil(5_000) { exists("appt-member-link") }
        rule.onNodeWithTag("appt-member-link").performClick()
        rule.waitUntil(5_000) { exists("member-book") }
        tap("member-book")
        rule.waitUntil(5_000) { exists("booking") }
        systemBack()
        rule.waitUntil(5_000) { exists("member-page") }
        systemBack()
        rule.waitUntil(5_000) { exists("appointment-detail") }
        systemBack()
        rule.waitUntil(5_000) { exists("staff-calendar") }
    }

    private fun notice(title: String, readAt: String?) =
        """{"id":"n1","kind":"appointment","title":"$title","body":"Body","target":{"kind":"appointment","id":"a1"},""" +
            """"created_at":"2026-10-29T10:00:00Z","read_at":${readAt?.let { "\"$it\"" }}}"""

    private fun list(vararg rows: String) =
        Answer.Reply(200, """{"data":[${rows.joinToString(",")}],"page":{"next_cursor":null,"has_more":false,"as_of":"2026-10-29T10:00:00Z"},"request_id":"r"}""")

    private fun shown(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    @Test fun `inbox detail reads again after a language switch`() {
        val s = staff("manager")
        val fake = env!!.fake
        val lang = java.util.concurrent.atomic.AtomicReference("he")
        fake.on("GET", "/me") { Answer.ok(meJson(admission = "admitted", staff = listOf("manager"), language = lang.get())) }
        fake.on("GET", "/branches/b1/me/notifications") { list(notice(if (lang.get() == "he") "שונה" else "Moved", "2026-10-29T10:01:00Z")) }
        fake.on("GET", "/branches/b1/me/notifications/n1") { Answer.ok(notice(if (lang.get() == "he") "שונה" else "Moved", "2026-10-29T10:01:00Z")) }
        tab("inbox")
        rule.waitUntil(5_000) { exists("inbox-item-n1") }
        rule.onNodeWithTag("inbox-item-n1").performClick()
        rule.waitUntil(5_000) { exists("inbox-detail") && shown("שונה") }
        rule.onNodeWithTag("inbox-back").performClick()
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
        fake.on("GET", "/branches/b1/me/notifications", list(notice("Moved", null)))
        fake.on("GET", "/branches/b1/me/notifications/n1", Answer.ok(notice("Moved", null)))
        fake.on("POST", "/branches/b1/me/notifications/n1/read", Answer.ok("""{"id":"n1","read_at":"2026-10-29T10:05:00Z"}"""))
        tab("inbox")
        rule.waitUntil(5_000) { exists("inbox-item-n1") }
        fun unread() = rule.onNodeWithTag("inbox-item-n1").fetchSemanticsNode().config[SemanticsProperties.ContentDescription].first().startsWith(hebrew(K.INBOX_UNREAD))
        assertTrue(unread())
        rule.onNodeWithTag("inbox-item-n1").performClick()
        rule.waitUntil(5_000) { fake.requestsTo("POST", "/branches/b1/me/notifications/n1/read").isNotEmpty() }
        // The refresh when the list comes back is still out, and the server's list is stale anyway.
        val hold = fake.hold("GET", "/branches/b1/me/notifications")
        rule.waitForIdle()
        rule.onNodeWithTag("inbox-back").performClick()
        rule.waitUntil(5_000) { hold.isReached }
        assertTrue("read, before the list refreshes", !unread())
        hold.release()
    }

    @Test fun `a fresh install's appearance is the device setting`() {
        staff("manager")
        tab("account")
        rule.waitUntil(5_000) { exists("theme-system") }
        rule.onNodeWithTag("theme-system").assertIsSelected()
        rule.onNodeWithTag("theme-light").assertIsNotSelected()
    }
}
