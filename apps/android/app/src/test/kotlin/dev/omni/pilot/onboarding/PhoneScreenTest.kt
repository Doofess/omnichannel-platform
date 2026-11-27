package dev.omni.pilot.onboarding

import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import dev.omni.pilot.ui.WORDMARK
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.LayoutDirection
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.auth.InMemoryRememberedAccountStore
import dev.omni.pilot.auth.RememberedAccount
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.editableText
import dev.omni.pilot.testing.english
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.meJson
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.testing.systemBack
import dev.omni.pilot.testing.testDeskTickets
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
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
    private var now = 1_700_000_000_000L
    private val sessionEnded = mutableStateOf(false)
    private val accessOff = mutableStateOf(false)
    private val nowStaff = mutableStateOf(false)
    private val branchSignedOut = mutableStateOf(false)
    private var noticeSeen = 0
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

    private var remembered = InMemoryRememberedAccountStore()

    // The host takes the screen away and brings it back, as opening the public branch page does.
    private val hidden = mutableStateOf(false)

    private fun leaveAndReturn() {
        hidden.value = true
        rule.waitForIdle()
        hidden.value = false
        rule.waitForIdle()
    }

    private fun screen(lang: Lang = Lang.he, shown: androidx.compose.runtime.State<RememberedAccount?>? = null) {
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
            finisher = SignInFinisher(env.auth, checker, env.gate, env.scope),
            desk = desk,
            scope = env.scope,
        )
        rule.setOmni(lang) {
            // What the host does with a back nobody above has taken; the screen's own handler is added after it and wins while enabled.
            val dispatcher = androidx.activity.compose.LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
            androidx.compose.runtime.DisposableEffect(Unit) {
                val outer = object : androidx.activity.OnBackPressedCallback(true) {
                    override fun handleOnBackPressed() { outerBacks++ }
                }
                dispatcher.addCallback(outer)
                onDispose { outer.remove() }
            }
            val stored by remembered.account.collectAsState()
            val entry = shown?.value ?: stored
            if (!hidden.value) PhoneScreen(
                vm, sessionEnded.value, onNoticeSeen = { noticeSeen++ }, accessOff = accessOff.value, nowStaff = nowStaff.value, branchSignedOut = branchSignedOut.value,
                remembered = entry, onForgetRemembered = { remembered.forget() },
            )
        }
    }

    private fun sendCode() {
        rule.onNodeWithTag("phone-input").performTextClearance()
        rule.onNodeWithTag("phone-input").performTextInput("050-000 9999")
        rule.onNodeWithTag("send-code").performClick()
        rule.waitUntil(5_000) { exists("code-input") }
    }

    @Test fun `the screen shows the logo, the heading and the legal line, and there is no sign-out button`() {
        screen()
        rule.onNodeWithTag("wordmark").assertContentDescriptionEquals(WORDMARK)
        rule.onNodeWithTag("wordmark").assert(SemanticsMatcher.keyNotDefined(SemanticsProperties.Text))
        assertTrue(rule.onAllNodesWithText(hebrew(K.SIGN_IN_PHONE_INSTEAD)).fetchSemanticsNodes().isNotEmpty())
        assertEquals(false, rule.onAllNodesWithText(hebrew(K.SIGN_IN_TITLE)).fetchSemanticsNodes().isNotEmpty())
        assertTrue(exists("legal-line"))
        assertEquals(false, exists("sign-out"))
        sendCode()
        assertEquals(false, exists("sign-out"))
    }

    @Test fun `on the code step the logo stays and the heading and the legal line go`() {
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
        assertEquals("the field starts empty", "", rule.onNodeWithTag("phone-input").editableText())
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

    @Test fun `an access-off end shows its own notice, not the revoked one`() {
        screen()
        accessOff.value = true
        sessionEnded.value = true
        rule.waitUntil(5_000) { exists("session-ended") }
        rule.onNodeWithTag("session-ended").assertTextEquals(hebrew(K.AUTH_SESSION_ENDED_ACCESS_OFF))
    }

    @Test fun `the sign-in screen shows the BRANCH_SIGNED_OUT text`() {
        screen()
        assertEquals(false, exists("session-ended"))
        branchSignedOut.value = true
        rule.waitUntil(5_000) { exists("session-ended") }
        rule.onNodeWithTag("session-ended").assertTextEquals(dev.omni.pilot.strings.Strings.errorMessage("BRANCH_SIGNED_OUT", dev.omni.pilot.strings.StringContext(dev.omni.pilot.strings.Lang.he, dev.omni.pilot.strings.Form.slash))!!)
        assertEquals(0, noticeSeen)
        sendCode()
        assertEquals(1, noticeSeen)
    }

    @Test fun `the sign-in screen offers no branch links`() {
        screen()
        assertEquals(false, exists("whatsapp"))
        assertEquals(false, exists("branch-open"))
        sendCode()
        assertEquals(false, exists("whatsapp"))
        assertEquals(false, exists("branch-open"))
    }

    @Test fun `the sign-in screen offers no branch links with a remembered card`() {
        remember()
        screen()
        assertTrue(exists("remembered-card"))
        assertEquals(false, exists("whatsapp"))
        assertEquals(false, exists("branch-open"))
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

    @Test fun `Android back on the code step returns to the number step with the code cleared`() {
        screen()
        sendCode()
        rule.onNodeWithTag("code-input").performTextInput("123456")
        rule.systemBack()
        rule.waitUntil(5_000) { exists("phone-input") }
        assertEquals(false, exists("code-input"))
        assertEquals("the system back was taken by the screen", 0, outerBacks)
        sendCode()
        assertEquals("", rule.onNodeWithTag("code-input").editableText())
    }

    @Test fun `the code step has a change-number button that returns to the number step with the code cleared (D494)`() {
        screen()
        assertEquals(false, exists("change-number"))
        sendCode()
        rule.onNodeWithTag("change-number").assertTextEquals(hebrew(K.PHONE_CHANGE_NUMBER))
        rule.onNodeWithTag("code-input").performTextInput("123456")
        rule.onNodeWithTag("change-number").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("phone-input") }
        assertEquals(false, exists("code-input"))
        assertEquals(false, exists("change-number"))
        sendCode()
        assertEquals("", rule.onNodeWithTag("code-input").editableText())
    }

    @Test fun `while the code check runs the change-number button is disabled (D494)`() {
        screen()
        sendCode()
        env.fake.on("POST", "/auth/sign-in/codes/c1/verify", Answer.problem(400, "CHALLENGE_INVALID"))
        val held = env.fake.hold("POST", "/auth/sign-in/codes/c1/verify")
        rule.onNodeWithTag("code-input").performTextInput("123456")
        rule.onNodeWithTag("verify").performClick()
        rule.waitUntil(5_000) { held.isReached }
        rule.onNodeWithTag("change-number").assertIsNotEnabled()
        held.release()
        rule.waitUntil(5_000) { exists("error") }
        rule.onNodeWithTag("change-number").assertIsEnabled()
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
        assertEquals("050-970-0001", rule.onNodeWithTag("phone-input").editableText())
    }

    @Test fun `the sign-in field starts empty with the example, shows the dashes while typing, and sends E164`() {
        screen()
        assertEquals("", rule.onNodeWithTag("phone-input").editableText())
        rule.onNodeWithTag("phone-input").performClick()
        rule.waitForIdle()
        rule.onNodeWithText(dev.omni.pilot.ui.PHONE_EXAMPLE).assertExists()
        rule.onNodeWithTag("phone-input").performTextInput("0501234567")
        rule.waitForIdle()
        assertEquals("050-123-4567", rule.onNodeWithTag("phone-input").editableText())
        rule.onNodeWithTag("send-code").performClick()
        rule.waitUntil(5_000) { exists("code-input") }
        assertTrue(env.fake.requestsTo("POST", "/auth/sign-in/codes").single().body.contains("\"phone_e164\":\"+972501234567\""))
    }

    @Test fun `the desk button is not offered during the wait`() {
        screen()
        sendCode()
        assertEquals(false, exists("desk-instead"))
    }

    private fun resendEnabled() = exists("resend") && runCatching { rule.onNodeWithTag("resend").assertIsEnabled() }.isSuccess

    private fun deskEnabled() = exists("desk-instead") && runCatching { rule.onNodeWithTag("desk-instead").assertIsEnabled() }.isSuccess

    @Test fun `the first wait ends with send again and no reception`() {
        screen()
        sendCode()
        now += 91_000
        rule.waitUntil(5_000) { resendEnabled() }
        assertEquals(false, exists("desk-instead"))
    }

    @Test fun `the second code replaces send again with reception after its wait`() {
        screen()
        sendCode()
        now += 91_000
        rule.waitUntil(5_000) { resendEnabled() }
        rule.onNodeWithTag("resend").performClick()
        rule.waitUntil(5_000) { !exists("resend") }
        assertTrue(exists("countdown"))
        assertEquals(false, exists("desk-instead"))
        now += 91_000
        rule.waitUntil(5_000) { deskEnabled() }
        assertEquals(false, exists("resend"))
    }

    private fun marks(tag: String) = rule.onAllNodes(
        androidx.compose.ui.test.hasTestTag("button-mark") and androidx.compose.ui.test.hasAnyAncestor(androidx.compose.ui.test.hasTestTag(tag)),
        useUnmergedTree = true,
    ).fetchSemanticsNodes().size

    @Test fun `the send-code and send-again buttons carry the WhatsApp mark (D495)`() {
        screen()
        assertEquals(1, marks("send-code"))
        sendCode()
        assertEquals(0, marks("verify"))
        assertEquals(0, marks("change-number"))
        now += 91_000
        rule.waitUntil(5_000) { resendEnabled() }
        assertEquals(1, marks("resend"))
    }

    private val gal = RememberedAccount("a1", "+972509700001", "גל כהן", null)

    private fun remember(entry: RememberedAccount = gal) {
        remembered = InMemoryRememberedAccountStore(entry)
    }

    private fun textNodes(text: String) = rule.onAllNodesWithText(text, useUnmergedTree = true).fetchSemanticsNodes()

    @Test fun `a remembered account shows the card and no number field`() {
        remember()
        screen()
        assertTrue(exists("remembered-card"))
        assertEquals(false, exists("phone-input"))
        assertEquals(false, exists("send-code"))
        rule.onNode(isHeading()).assertTextEquals(hebrew(K.AUTH_REMEMBERED_HEADING))
        assertEquals(1, textNodes("גל כהן").size)
        assertEquals(1, textNodes("050-970-0001").size)
        assertTrue(exists("use-number"))
        assertTrue(exists("legal-line"))
        rule.onNodeWithContentDescription(hebrew(K.AUTH_REMEMBERED_PICK, "name" to "גל כהן")).assertExists()
        rule.onNodeWithContentDescription(hebrew(K.AUTH_REMEMBERED_FORGET_PHONE, "name" to "גל כהן")).assertExists()
    }

    @Test fun `a tap on the card sends the code to the remembered number`() {
        remember()
        screen()
        rule.onNodeWithTag("remembered-card").performClick()
        rule.waitUntil(5_000) { exists("code-input") }
        assertEquals(
            """{"phone_e164":"+972509700001","install_id":"11111111-2222-4333-8444-555555555555","locale":"he","client":"android"}""",
            env.fake.requestsTo("POST", "/auth/sign-in/codes").single().body,
        )
        rule.onNodeWithTag("code-sent-to").assertTextEquals(hebrew(K.PHONE_CODE_SENT_TO, "phone" to "050-970-0001"))
        assertEquals(1, noticeSeen)
    }

    @Test fun `back from the code step returns to the card`() {
        remember()
        screen()
        rule.onNodeWithTag("remembered-card").performClick()
        rule.waitUntil(5_000) { exists("code-input") }
        rule.systemBack()
        rule.waitUntil(5_000) { exists("remembered-card") }
        assertEquals(false, exists("phone-input"))
        assertEquals(0, outerBacks)
    }

    @Test fun `use-number shows the field and back returns to the card`() {
        remember()
        screen()
        rule.onNodeWithTag("use-number").performClick()
        rule.waitUntil(5_000) { exists("phone-input") }
        assertEquals("", rule.onNodeWithTag("phone-input").editableText())
        assertEquals(false, exists("remembered-card"))
        rule.systemBack()
        rule.waitUntil(5_000) { exists("remembered-card") }
        assertEquals(0, outerBacks)
    }

    @Test fun `back from the code step after use-number returns to the field`() {
        remember()
        screen()
        rule.onNodeWithTag("use-number").performClick()
        rule.waitUntil(5_000) { exists("phone-input") }
        sendCode()
        rule.systemBack()
        rule.waitUntil(5_000) { exists("phone-input") }
        assertEquals(false, exists("remembered-card"))
        assertEquals(0, outerBacks)
    }

    @Test fun `confirming the forget dialog clears the entry and shows the field`() {
        remember()
        screen()
        rule.onNodeWithTag("remembered-forget").performClick()
        rule.waitUntil(5_000) { exists("forget-confirm") }
        assertTrue(textNodes(hebrew(K.AUTH_REMEMBERED_FORGET_PHONE_TITLE, "name" to "גל כהן")).isNotEmpty())
        assertTrue(textNodes(hebrew(K.AUTH_REMEMBERED_FORGET_PHONE_BODY)).isNotEmpty())
        rule.onNodeWithTag("forget-confirm").assertTextEquals(hebrew(K.AUTH_REMEMBERED_FORGET_CONFIRM))
        rule.onNodeWithTag("forget-confirm").performClick()
        rule.waitUntil(5_000) { exists("phone-input") }
        assertEquals(false, exists("remembered-card"))
        assertEquals(null, remembered.account.value)
    }

    @Test fun `the forget dialog does not carry over to another account`() {
        val other = RememberedAccount("a2", "+972509700002", "עלי", null)
        val shown = mutableStateOf<RememberedAccount?>(gal)
        screen(shown = shown)
        rule.onNodeWithTag("remembered-forget").performClick()
        rule.waitUntil(5_000) { exists("forget-dialog") }
        shown.value = other
        rule.waitForIdle()
        assertEquals(false, exists("forget-dialog"))
        assertTrue(exists("remembered-card"))
    }

    @Test fun `cancelling the forget dialog keeps the card`() {
        remember()
        screen()
        rule.onNodeWithTag("remembered-forget").performClick()
        rule.waitUntil(5_000) { exists("forget-cancel") }
        rule.onNodeWithTag("forget-cancel").assertTextEquals(hebrew(K.COMMON_CANCEL))
        rule.onNodeWithTag("forget-cancel").performClick()
        rule.waitUntil(5_000) { !exists("forget-confirm") }
        assertTrue(exists("remembered-card"))
        assertEquals(gal, remembered.account.value)
    }

    @Test fun `an entry without a name shows the number once and labels the x with it`() {
        remember(RememberedAccount("a1", "+972509700001", null, null))
        screen()
        assertEquals(1, textNodes("050-970-0001").size)
        assertEquals(false, exists("remembered-name"))
        rule.onNodeWithContentDescription(hebrew(K.AUTH_REMEMBERED_FORGET_PHONE, "name" to "050-970-0001")).assertExists()
    }

    @Test fun `the session-ended notice shows above the card`() {
        remember()
        sessionEnded.value = true
        screen()
        rule.waitUntil(5_000) { exists("session-ended") }
        val notice = rule.onNodeWithTag("session-ended").fetchSemanticsNode().boundsInRoot.top
        val card = rule.onNodeWithTag("remembered-card").fetchSemanticsNode().boundsInRoot.top
        assertTrue("notice $notice above card $card", notice < card)
    }

    @Test fun `a rate limit shows the countdown under the card, which is disabled and sends nothing`() {
        remember()
        env.fake.on("POST", "/auth/sign-in/codes", Answer.problem(429, "RATE_LIMITED", "\"retry_after_seconds\":42"))
        screen()
        rule.onNodeWithTag("remembered-card").performClick()
        rule.waitUntil(5_000) { exists("rate-limited") }
        rule.onNodeWithTag("rate-limited").assertTextEquals(hebrew(K.AUTH_CODE_RATE_LIMITED, "count" to 1))
        assertTrue(exists("remembered-card"))
        rule.onNodeWithTag("remembered-card").assertIsNotEnabled()
        rule.onNodeWithTag("remembered-card").performClick()
        rule.waitForIdle()
        assertEquals(1, env.fake.requestsTo("POST", "/auth/sign-in/codes").size)
        rule.onNodeWithTag("remembered-forget").assertIsEnabled()
    }

    @Test fun `a refused send to the number a code just went to explains the wait and disables send`() {
        val ok = """{"challenge_id":"c1","expires_at":"2026-10-29T10:00:00Z","resend_after":"${Instant.ofEpochMilli(now + 90_000)}"}"""
        env.fake.on("POST", "/auth/sign-in/codes", Answer.ok(ok), Answer.problem(429, "RATE_LIMITED", "\"retry_after_seconds\":42"))
        screen()
        sendCode()
        rule.onNodeWithTag("change-number").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("phone-input") }
        rule.onNodeWithTag("send-code").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("already-sent") }
        rule.onNodeWithTag("already-sent").assertTextEquals(hebrew(K.PHONE_ALREADY_SENT, "seconds" to 42))
        assertEquals(false, exists("countdown"))
        assertEquals(false, exists("code-input"))
        rule.onNodeWithTag("send-code").assertIsNotEnabled()
    }

    // D498: a code "early" went to the number (resend wait 90 s, expiry [expiresInMs]); the person changed the number and sent again: refused for 42 s.
    private fun refusedAfterACode(
        expiresInMs: Long = 300_000,
        retry: Int = 42,
        shown: String = "already-sent",
        beforeChange: () -> Unit = {},
    ) {
        val ok = """{"challenge_id":"early","expires_at":"${Instant.ofEpochMilli(now + expiresInMs)}","resend_after":"${Instant.ofEpochMilli(now + 90_000)}"}"""
        val second = """{"challenge_id":"second","expires_at":"${Instant.ofEpochMilli(now + expiresInMs)}","resend_after":"${Instant.ofEpochMilli(now + 90_000)}"}"""
        env.fake.on("POST", "/auth/sign-in/codes", Answer.ok(ok), Answer.problem(429, "RATE_LIMITED", "\"retry_after_seconds\":$retry"), Answer.ok(second))
        env.fake.on("POST", "/auth/sign-in/codes/early/verify", Answer.problem(400, "CHALLENGE_INVALID"))
        screen()
        sendCode()
        beforeChange()
        rule.onNodeWithTag("change-number").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("phone-input") }
        rule.onNodeWithTag("send-code").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists(shown) }
    }

    @Test fun `a long refusal after a code is the generic too-many-attempts line, with no got-code (review A)`() {
        refusedAfterACode(retry = 3540, shown = "rate-limited")
        assertEquals(false, exists("already-sent"))
        assertEquals(false, exists("got-code"))
        rule.onNodeWithTag("rate-limited").assertTextEquals(hebrew(K.AUTH_CODE_RATE_LIMITED, "count" to 59))
    }

    @Test fun `an earlier code that was tried is not offered again (review B)`() {
        refusedAfterACode(beforeChange = {
            rule.onNodeWithTag("code-input").performTextInput("123456")
            rule.onNodeWithTag("verify").performClick()
            rule.waitUntil(5_000) { exists("error") }
        })
        assertEquals(false, exists("got-code"))
    }

    @Test fun `typing another number during the wait hides the line and the button, enables send, and sends there (review C)`() {
        refusedAfterACode()
        rule.onNodeWithTag("phone-input").performTextClearance()
        rule.onNodeWithTag("phone-input").performTextInput("050-000 8888")
        rule.waitUntil(5_000) { !exists("already-sent") }
        assertEquals(false, exists("got-code"))
        rule.onNodeWithTag("send-code").assertIsEnabled()
        rule.onNodeWithTag("phone-input").performTextClearance()
        rule.onNodeWithTag("phone-input").performTextInput("050-000 9999")
        rule.waitUntil(5_000) { exists("already-sent") }
        assertTrue(exists("got-code"))
        rule.onNodeWithTag("send-code").assertIsNotEnabled()
        rule.onNodeWithTag("phone-input").performTextClearance()
        rule.onNodeWithTag("phone-input").performTextInput("050-000 8888")
        rule.waitUntil(5_000) { !exists("already-sent") }
        rule.onNodeWithTag("send-code").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("code-input") }
        assertTrue(env.fake.requestsTo("POST", "/auth/sign-in/codes").last().body.contains("+972500008888"))
    }

    @Test fun `the already-sent line offers a button back to the earlier code, which verifies against the earlier challenge (D498)`() {
        refusedAfterACode()
        rule.onNodeWithTag("got-code").assertTextEquals(hebrew(K.PHONE_GOT_CODE))
        rule.onNodeWithTag("got-code").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("code-input") }
        assertTrue(exists("code-sent-to"))
        assertEquals(false, exists("already-sent"))
        assertEquals(false, exists("got-code"))
        assertEquals("", rule.onNodeWithTag("code-input").editableText())
        rule.onNodeWithTag("code-input").performTextInput("123456")
        rule.onNodeWithTag("verify").performClick()
        rule.waitUntil(5_000) { env.fake.requestsTo("POST", "/auth/sign-in/codes/early/verify").isNotEmpty() }
    }

    @Test fun `the got-code button stays after the already-sent wait ends (D498)`() {
        refusedAfterACode()
        now += 43_000
        rule.waitUntil(10_000) { !exists("already-sent") }
        assertTrue(exists("got-code"))
    }

    @Test fun `the got-code button goes when the earlier code expires (D498)`() {
        refusedAfterACode()
        assertTrue(exists("got-code"))
        now += 301_000
        rule.waitUntil(10_000) { !exists("got-code") }
    }

    @Test fun `going back to the earlier code continues its resend wait (D498)`() {
        refusedAfterACode()
        now += 30_000
        rule.onNodeWithTag("got-code").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("code-input") }
        rule.onNodeWithTag("countdown").assertTextEquals(hebrew(K.COMMON_TRY_AGAIN_IN, "seconds" to 60))
    }

    @Test fun `a refused first send to a never-sent number has no got-code button (D498)`() {
        refusedFirstSend(42)
        assertEquals(false, exists("got-code"))
    }

    private fun refusedFirstSend(retryAfter: Int) {
        env.fake.on("POST", "/auth/sign-in/codes", Answer.problem(429, "RATE_LIMITED", "\"retry_after_seconds\":$retryAfter"))
        screen()
        rule.onNodeWithTag("phone-input").performTextClearance()
        rule.onNodeWithTag("phone-input").performTextInput("050-000 9999")
        rule.onNodeWithTag("send-code").performClick()
        rule.waitUntil(5_000) { exists("rate-limited") }
    }

    @Test fun `a refused first send to a number shows the too-many-attempts line in minutes and disables send`() {
        refusedFirstSend(3540)
        rule.onNodeWithTag("rate-limited").assertTextEquals(hebrew(K.AUTH_CODE_RATE_LIMITED, "count" to 59))
        assertEquals(false, exists("countdown"))
        assertEquals(false, exists("already-sent"))
        rule.onNodeWithTag("send-code").assertIsNotEnabled()
    }

    @Test fun `the too-many-attempts minutes round up`() {
        refusedFirstSend(42)
        rule.onNodeWithTag("rate-limited").assertTextEquals(hebrew(K.AUTH_CODE_RATE_LIMITED, "count" to 1))
    }

    @Test fun `when the wait ends the too-many-attempts line goes and send is enabled`() {
        refusedFirstSend(2)
        now += 3_000
        rule.waitUntil(10_000) { !exists("rate-limited") }
        rule.onNodeWithTag("send-code").assertIsEnabled()
    }

    @Test fun `a desk request for another number starts in the field`() {
        remember()
        tickets.save(DeskTicket("fake-pickup-token-for-tests", "A1B2C3", "+972509700002", "2026-11-08T10:00:00Z"))
        screen()
        assertTrue(exists("phone-input"))
        assertEquals(false, exists("remembered-card"))
        assertEquals("050-970-0002", rule.onNodeWithTag("phone-input").editableText())
    }

    @Test fun `a desk request for the remembered number keeps the card`() {
        remember()
        tickets.save(DeskTicket("fake-pickup-token-for-tests", "A1B2C3", "+972509700001", "2026-11-08T10:00:00Z"))
        screen()
        assertTrue(exists("remembered-card"))
    }

    @Test fun `in English the card reads left to right and the number starts under the name`() {
        remember(RememberedAccount("a1", "+972509700001", "Gal Cohen", null))
        screen(lang = Lang.en)
        rule.onNode(isHeading()).assertTextEquals(english(K.AUTH_REMEMBERED_HEADING))
        rule.onNodeWithContentDescription(english(K.AUTH_REMEMBERED_PICK, "name" to "Gal Cohen")).assertExists()
        val name = rule.onNodeWithTag("remembered-name", useUnmergedTree = true).fetchSemanticsNode()
        val phone = rule.onNodeWithTag("remembered-phone", useUnmergedTree = true).fetchSemanticsNode()
        assertEquals(LayoutDirection.Ltr, phone.layoutInfo.layoutDirection)
        assertEquals(name.boundsInRoot.left, phone.boundsInRoot.left, 1f)
    }

    @Test fun `in Hebrew the number is left to right and ends where the name ends`() {
        remember()
        screen()
        val name = rule.onNodeWithTag("remembered-name", useUnmergedTree = true).fetchSemanticsNode()
        val phone = rule.onNodeWithTag("remembered-phone", useUnmergedTree = true).fetchSemanticsNode()
        assertEquals(LayoutDirection.Ltr, phone.layoutInfo.layoutDirection)
        assertEquals(name.boundsInRoot.right, phone.boundsInRoot.right, 1f)
    }

    @Test fun `the number view survives a visit to the branch page`() {
        remember()
        screen()
        rule.onNodeWithTag("use-number").performClick()
        rule.waitUntil(5_000) { exists("phone-input") }
        leaveAndReturn()
        assertTrue(exists("phone-input"))
        assertEquals(false, exists("remembered-card"))
        rule.systemBack()
        rule.waitUntil(5_000) { exists("remembered-card") }
    }

    @Test fun `back from the code step returns to the field after a visit to the branch page`() {
        remember()
        screen()
        rule.onNodeWithTag("use-number").performClick()
        rule.waitUntil(5_000) { exists("phone-input") }
        sendCode()
        leaveAndReturn()
        assertTrue(exists("code-input"))
        rule.systemBack()
        rule.waitUntil(5_000) { exists("phone-input") }
        assertEquals(false, exists("remembered-card"))
        assertEquals(0, outerBacks)
    }

    @Test fun `a long name at a large font stays on one line and the x stays inside the card`() {
        rule.setOmni(Lang.he) {
            val d = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(d.density, fontScale = 1.3f)) {
                Box(Modifier.width(360.dp).testTag("host")) {
                    RememberedCard(
                        RememberedAccount("a1", "+972509700001", "גל כהן בן אברהם ובת שבע לוי-מזרחי השני מאוד ארוך", null),
                        enabled = true, forgetEnabled = true, onPick = {}, onForget = {},
                    )
                }
            }
        }
        val host = rule.onNodeWithTag("host").fetchSemanticsNode().boundsInRoot
        val x = rule.onNodeWithTag("remembered-forget").fetchSemanticsNode().boundsInRoot
        assertTrue("x $x inside $host", x.left >= host.left - 1f && x.right <= host.right + 1f)
        val name = rule.onNodeWithTag("remembered-name", useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        val phone = rule.onNodeWithTag("remembered-phone", useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        assertTrue("name ${name.height} is one line (phone ${phone.height})", name.height < 2 * phone.height)
    }

    @Test fun `a now-staff end shows its own notice with the form of address, not the revoked one`() {
        screen()
        nowStaff.value = true
        sessionEnded.value = true
        rule.waitUntil(5_000) { exists("session-ended") }
        rule.onNodeWithTag("session-ended").assertTextEquals(hebrew(K.AUTH_SESSION_ENDED_NOW_STAFF))
    }
}
