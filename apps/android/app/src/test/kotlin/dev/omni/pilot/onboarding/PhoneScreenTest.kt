package dev.omni.pilot.onboarding

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.LayoutDirection
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.branch.BranchFixtures
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.editableText
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.meJson
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.testing.systemBack
import dev.omni.pilot.testing.testDeskTickets
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class PhoneScreenTest {
    @get:Rule val rule = createComposeRule()
    private lateinit var env: TestEnv
    private val now = 1_700_000_000_000L
    private val sessionEnded = mutableStateOf(false)
    private var noticeSeen = 0
    private var branchOpened = 0
    private var outerBacks = 0

    @Before fun setUp() {
        env = TestEnv(SessionStatus.NotAuthenticated)
        env.fake.on("GET", "/me", Answer.ok(meJson()))
        env.fake.on(
            "POST", "/auth/sign-in/codes",
            Answer.ok("""{"challenge_id":"c1","expires_at":"2026-10-29T10:00:00Z","resend_after":"${Instant.ofEpochMilli(now + 90_000)}"}"""),
        )
    }

    @After fun tearDown() {
        env.close()
    }

    private fun exists(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()

    private val tickets = testDeskTickets()
    private lateinit var desk: DeskSignInModel

    private fun screen(whatsapp: String? = null) {
        val checker = AdmissionChecker(env.fake.api, IdempotentCall(), "b1") { env.gate.refreshMe() }
        desk = DeskSignInModel(
            env.fake.api, tickets, { "11111111-2222-4333-8444-555555555555" }, "b1",
            SignInFinisher(env.auth, checker, env.gate, env.scope), env.scope, Dispatchers.Unconfined,
        )
        val vm = PhoneViewModel(
            api = env.fake.api,
            calls = IdempotentCall(),
            clock = { now },
            installationId = { "11111111-2222-4333-8444-555555555555" },
            pilotBranchId = "b1",
            finisher = SignInFinisher(env.auth, checker, env.gate, env.scope),
            desk = desk,
            scope = env.scope,
        )
        if (whatsapp != null) {
            env.fake.on("GET", "/public/branches/b1", Answer.ok(BranchFixtures.json().replace(""""whatsapp_url":null""", """"whatsapp_url":"$whatsapp"""")))
            runBlocking { vm.loadBranchLink() }
        }
        rule.setOmni {
            // What the host does with a back nobody above has taken; the screen's own handler is added after it and wins while enabled.
            val dispatcher = androidx.activity.compose.LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
            androidx.compose.runtime.DisposableEffect(Unit) {
                val outer = object : androidx.activity.OnBackPressedCallback(true) {
                    override fun handleOnBackPressed() { outerBacks++ }
                }
                dispatcher.addCallback(outer)
                onDispose { outer.remove() }
            }
            PhoneScreen(vm, sessionEnded.value, onNoticeSeen = { noticeSeen++ }, onOpenBranch = { branchOpened++ })
        }
    }

    private fun sendCode() {
        rule.onNodeWithTag("phone-input").performTextClearance()
        rule.onNodeWithTag("phone-input").performTextInput("050-000 9999")
        rule.onNodeWithTag("send-code").performClick()
        rule.waitUntil(5_000) { exists("code-input") }
    }

    @Test fun `the screen shows the name in type, the heading and the legal line, and there is no sign-out button`() {
        screen()
        rule.onNodeWithTag("wordmark").assertTextEquals("GymBro")
        assertTrue(rule.onAllNodesWithText(hebrew(K.SIGN_IN_PHONE_INSTEAD)).fetchSemanticsNodes().isNotEmpty())
        assertEquals(false, rule.onAllNodesWithText(hebrew(K.SIGN_IN_TITLE)).fetchSemanticsNodes().isNotEmpty())
        assertTrue(exists("legal-line"))
        assertEquals(false, exists("sign-out"))
        sendCode()
        assertEquals(false, exists("sign-out"))
    }

    @Test fun `on the code step the name stays and the heading and the legal line go`() {
        screen()
        sendCode()
        assertTrue(exists("wordmark"))
        assertEquals(false, exists("legal-line"))
        assertEquals(false, rule.onAllNodesWithText(hebrew(K.SIGN_IN_PHONE_INSTEAD)).fetchSemanticsNodes().isNotEmpty())
    }

    @Test fun `each step has exactly one heading for a screen reader, the code step's is the sent-to line`() {
        screen()
        rule.onNode(isHeading()).assertTextEquals(hebrew(K.SIGN_IN_PHONE_INSTEAD))
        sendCode()
        rule.onNode(isHeading()).assertIsDisplayed()
        rule.onNodeWithTag("code-sent-to").assert(isHeading())
    }

    @Test fun `the phone field is LTR and the code field accepts six digits only`() {
        screen()
        // The screen is Hebrew (RTL); the number is not.
        assertEquals(LayoutDirection.Ltr, rule.onNodeWithTag("phone-input").fetchSemanticsNode().layoutInfo.layoutDirection)
        assertEquals("+972", rule.onNodeWithTag("phone-input").editableText())
        sendCode()
        assertEquals(LayoutDirection.Ltr, rule.onNodeWithTag("code-input").fetchSemanticsNode().layoutInfo.layoutDirection)
        rule.onNodeWithTag("code-input").performTextInput("12a34b567890")
        rule.waitForIdle()
        assertEquals("123456", rule.onNodeWithTag("code-input").editableText())
        assertEquals(
            """{"phone_e164":"+972500009999","install_id":"11111111-2222-4333-8444-555555555555","locale":"he","client":"android"}""",
            env.fake.requestsTo("POST", "/auth/sign-in/codes").single().body,
        )
    }

    @Test fun `verify stays disabled until six digits are in`() {
        screen()
        sendCode()
        rule.onNodeWithTag("verify").assertIsNotEnabled()
        rule.onNodeWithTag("code-input").performTextInput("123456")
        rule.onNodeWithTag("verify").assertIsEnabled()
    }

    @Test fun `the resend button is disabled while the countdown runs and shows tryAgainIn`() {
        screen()
        sendCode()
        rule.onNodeWithTag("resend").assertIsNotEnabled()
        rule.onNodeWithTag("countdown").assertTextEquals(hebrew(K.COMMON_TRY_AGAIN_IN, "seconds" to 90))
    }

    @Test fun `the session-ended banner shows while sessionEnded is true and sending a code reports it seen`() {
        screen()
        assertEquals(false, exists("session-ended"))
        sessionEnded.value = true
        rule.waitUntil(5_000) { exists("session-ended") }
        rule.onNodeWithTag("session-ended").assertTextEquals(hebrew(K.AUTH_SESSION_ENDED_REVOKED))
        assertEquals(0, noticeSeen)
        sendCode()
        assertEquals(1, noticeSeen)
    }

    @Test fun `branch-open calls onOpenBranch`() {
        screen()
        rule.onNodeWithTag("branch-open").performClick()
        assertEquals(1, branchOpened)
    }

    @Test fun `the whatsapp button shows on both steps only when the branch link is set`() {
        screen()
        assertEquals(false, exists("whatsapp"))
        sendCode()
        assertEquals(false, exists("whatsapp"))
    }

    @Test fun `with a branch link the whatsapp button shows on the number and on the code step`() {
        screen(whatsapp = "https://wa.me/972500000000")
        rule.onNodeWithTag("whatsapp").assertTextEquals(hebrew(K.PENDING_WHATSAPP))
        sendCode()
        rule.onNodeWithTag("whatsapp").assertTextEquals(hebrew(K.PENDING_WHATSAPP))
    }

    @Test fun `the desk notice banner shows deskSignIn_expired and the next send consumes it`() {
        tickets.save(DeskTicket("fake-pickup-token-for-tests", "A1B2C3", "+972509700001", "2026-11-08T10:00:00Z"))
        env.fake.on("POST", "/auth/desk-sign-in/status", Answer.ok("""{"state":"expired"}"""))
        screen()
        runBlocking { desk.poll() }
        rule.waitUntil(5_000) { exists("desk-notice") }
        rule.onNodeWithTag("desk-notice").assertTextEquals(hebrew(K.DESK_SIGN_IN_EXPIRED))
        sendCode()
        assertEquals(false, exists("desk-notice"))
    }

    @Test fun `desk_finish_error_shows_on_the_phone_screen_and_clears_on_send`() {
        tickets.save(DeskTicket("fake-pickup-token-for-tests", "A1B2C3", "+972509700001", "2026-11-08T10:00:00Z"))
        env.fake.on(
            "POST", "/auth/desk-sign-in/status",
            Answer.ok("""{"state":"approved","session":{"access_token":"fake-access","refresh_token":"fake-refresh","expires_in":3600},"account_id":"a1"}"""),
        )
        env.gateway.importError = java.io.IOException("simulated")
        screen()
        runBlocking { desk.poll() }
        rule.waitUntil(5_000) { exists("error") }
        rule.onNodeWithTag("error").assertTextEquals(hebrew(K.COMMON_NETWORK_ERROR))
        sendCode()
        assertEquals(false, exists("error"))
    }

    @Test fun `the code step has no change-number button, Android back returns to the number step with the code cleared`() {
        screen()
        sendCode()
        assertEquals(false, exists("change-number"))
        rule.onNodeWithTag("code-input").performTextInput("123456")
        rule.systemBack()
        rule.waitUntil(5_000) { exists("phone-input") }
        assertEquals(false, exists("code-input"))
        assertEquals("the system back was taken by the screen", 0, outerBacks)
        sendCode()
        assertEquals("", rule.onNodeWithTag("code-input").editableText())
        assertEquals(false, exists("change-number"))
    }

    @Test fun `while the code check runs Android back does nothing and is still swallowed`() {
        screen()
        sendCode()
        env.fake.on("POST", "/auth/sign-in/codes/c1/verify", Answer.problem(400, "CHALLENGE_INVALID"))
        val held = env.fake.hold("POST", "/auth/sign-in/codes/c1/verify")
        rule.onNodeWithTag("code-input").performTextInput("123456")
        rule.onNodeWithTag("verify").performClick()
        rule.waitUntil(5_000) { held.isReached }
        rule.systemBack()
        assertTrue("still on the code step", exists("code-input"))
        assertEquals("swallowed, not passed on", 0, outerBacks)
        held.release()
        rule.waitUntil(5_000) { exists("error") }
        rule.systemBack()
        rule.waitUntil(5_000) { exists("phone-input") }
    }

    @Test fun `on the number step Android back is not intercepted`() {
        screen()
        assertTrue(exists("phone-input"))
        rule.systemBack()
        assertEquals("left to the app", 1, outerBacks)
        assertTrue(exists("phone-input"))
    }

    @Test fun `the number is pre-filled from the last desk phone`() {
        tickets.save(DeskTicket("fake-pickup-token-for-tests", "A1B2C3", "+972509700001", "2026-11-08T10:00:00Z"))
        screen()
        // The ticket is still open here, but a model that holds one carries its phone as the last one.
        assertEquals("+972509700001", rule.onNodeWithTag("phone-input").editableText())
    }

    @Test fun `the desk button is not offered during the wait`() {
        screen()
        sendCode()
        assertEquals(false, exists("desk-instead"))
    }
}
