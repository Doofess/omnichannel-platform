package dev.omni.pilot.shell

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.LayoutDirection
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.inbox.NotificationTap
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.english
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.meJson
import java.io.File
import java.time.Instant
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class AppRootTest {
    @get:Rule val rule = createComposeRule()
    private var env: TestEnv? = null
    private val file = File(System.getProperty("java.io.tmpdir"), "root-${UUID.randomUUID()}.preferences_pb")

    @After fun tearDown() {
        env?.close()
        file.delete()
    }

    private fun services(initial: SessionStatus, now: Long = 0L): AppServices {
        val e = TestEnv(initial).also { env = it }
        val prefs = Prefs(PreferenceDataStoreFactory.create(scope = e.scope) { file })
        // The same wiring as AppGraph: the next account must not inherit the acting role.
        e.auth.addOnSignedOut { prefs.clearActingRole() }
        return AppServices(
            api = e.fake.api, auth = e.auth, gate = e.gate, prefs = prefs,
            pilotBranchId = e.branchId, googleClientId = "", scope = e.scope, clock = { now },
        )
    }

    @Test fun `with no session the sign-in screen shows`() {
        val s = services(SessionStatus.NotAuthenticated)
        env!!.fake.on("GET", "/auth/configuration", Answer.ok("""{"signup_methods":[],"passkey_supported":false,"phone_code_digits":6}"""))
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("email") }
        rule.onNodeWithTag("email").assertIsDisplayed()
    }

    @Test fun `with a home route the five tabs show in order with their Hebrew titles`() {
        val s = services(SessionStatus.Authenticated("u1"))
        env!!.fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted")))
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("tab-home") }
        val keys = listOf(K.TABS_HOME, K.TABS_APPOINTMENTS, K.TABS_BRANCH, K.TABS_INBOX, K.TABS_ACCOUNT)
        val tags = listOf("tab-home", "tab-appointments", "tab-branch", "tab-inbox", "tab-account")
        val lefts = tags.map { rule.onNodeWithTag(it).fetchSemanticsNode().boundsInRoot.left }
        // Right to left: each next tab sits further left.
        assertEquals(lefts.sortedDescending(), lefts)
        for (k in keys) assertTrue(rule.onAllNodesWithText(hebrew(k)).fetchSemanticsNodes().isNotEmpty())
    }

    @Test fun `switching the language to English flips the layout direction without recreating`() {
        val s = services(SessionStatus.Authenticated("u1"))
        val fake = env!!.fake
        fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", language = "he")), Answer.ok(meJson(admission = "admitted", language = "en", version = 4)))
        fake.on("PATCH", "/me/preferences", Answer.ok("""{"language":"en","version":4,"updated_at":"2026-10-29T10:00:00Z"}"""))
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("tabs-root") }
        assertEquals(LayoutDirection.Rtl, rule.onNodeWithTag("tabs-root").fetchSemanticsNode().layoutInfo.layoutDirection)
        runBlocking { s.account().setLanguage(Lang.en) }
        rule.waitUntil(5_000) {
            rule.onAllNodesWithText(english(K.TABS_HOME)).fetchSemanticsNodes().isNotEmpty()
        }
        assertEquals(LayoutDirection.Ltr, rule.onNodeWithTag("tabs-root").fetchSemanticsNode().layoutInfo.layoutDirection)
        assertTrue(fake.routes.contains("PATCH /me/preferences"))
    }

    @Test fun `sign out finishes and clears the acting role when the screen is disposed during the call`() {
        val s = services(SessionStatus.Authenticated("u1"))
        val fake = env!!.fake
        fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", staff = listOf("trainer"))))
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        fake.on("POST", "/auth/signout") {
            entered.countDown()
            release.await(10, TimeUnit.SECONDS)
            Answer.ok("""{"signed_out":true}""")
        }
        runBlocking { s.prefs.setActingRole(ActingRole.trainer) }
        runBlocking { s.gate.refreshMe() }
        val shown = mutableStateOf(true)
        rule.setContent { if (shown.value) AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("tab-account") }
        rule.onNodeWithTag("tab-account").performClick()
        // The tab content runs under the glass bar, so scroll to the end of the page (clear of the bar) before tapping.
        rule.waitUntil(5_000) { rule.onAllTags("sign-out") }
        rule.onNodeWithTag("sign-out").performScrollTo()
        rule.onNode(hasScrollAction()).performTouchInput { swipeUp(startY = height / 2f, endY = 0f) }
        rule.waitForIdle()
        // The semantics action, not a touch: under load a touch near the bar's edge was lost and the call never started.
        rule.onNodeWithTag("sign-out").performSemanticsAction(SemanticsActions.OnClick)
        assertTrue(entered.await(10, TimeUnit.SECONDS))
        // A rotation or a dark-mode switch disposes the composition while the server call is still out.
        shown.value = false
        rule.waitForIdle()
        release.countDown()
        rule.waitUntil(5_000) { env!!.gateway.calls.contains("signOutLocal") }
        rule.waitUntil(5_000) { runBlocking { s.prefs.actingRole.first() } == null }
    }

    @Test fun `a notification tap opens its item in the Inbox tab, and an unreadable one shows inbox gone`() {
        val s = services(SessionStatus.Authenticated("u1"))
        val fake = env!!.fake
        fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted")))
        fake.on(
            "GET", "/branches/b1/me/notifications/n1",
            Answer.ok(
                """{"id":"n1","kind":"appointment","title":"Moved","body":"Now at ten","target":{"kind":"appointment","id":"a1"},""" +
                    """"created_at":"2026-10-29T10:00:00Z","read_at":"2026-10-29T10:01:00Z"}""",
            ),
        )
        // The tap arrives before the shell is up (a cold start from the notification) and waits for Home.
        s.pendingTap.value = NotificationTap("n1", "b1")
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllNodesWithText("Moved").fetchSemanticsNodes().isNotEmpty() }
        assertEquals(null, s.pendingTap.value)

        // A second tap, for an item this account cannot read.
        s.pendingTap.value = NotificationTap("other", "b1")
        rule.waitUntil(5_000) { rule.onAllNodesWithText(hebrew(K.INBOX_GONE)).fetchSemanticsNodes().isNotEmpty() }
    }

    @Test fun `the phone code step and countdown survive the composition being recreated`() {
        val now = 1_700_000_000_000L
        val s = services(SessionStatus.Authenticated("u1"), now)
        val fake = env!!.fake
        fake.on("GET", "/me", Answer.ok(meJson(phoneRequired = true)))
        fake.on(
            "POST", "/auth/phone-challenges",
            Answer.ok("""{"challenge_id":"c1","expires_at":"2026-10-29T10:00:00Z","resend_after":"${Instant.ofEpochMilli(now + 90_000)}"}"""),
        )
        runBlocking { s.gate.refreshMe() }
        val shown = mutableStateOf(true)
        rule.setContent { if (shown.value) AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("phone-input") }
        rule.onNodeWithTag("phone-input").performTextClearance()
        rule.onNodeWithTag("phone-input").performTextInput("050-000 9999")
        rule.onNodeWithTag("send-code").performClick()
        rule.waitUntil(5_000) { rule.onAllTags("code-input") }
        shown.value = false
        rule.waitForIdle()
        shown.value = true
        rule.waitUntil(5_000) { rule.onAllTags("code-input") }
        rule.onNodeWithTag("countdown").assertTextEquals(hebrew(K.COMMON_TRY_AGAIN_IN, "seconds" to 90))
        assertEquals(1, fake.requestsTo("POST", "/auth/phone-challenges").size)
    }
}

private fun ComposeContentTestRule.onAllTags(tag: String): Boolean = onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()
