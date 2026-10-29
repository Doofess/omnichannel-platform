package dev.omni.pilot.onboarding

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.LayoutDirection
import dev.omni.pilot.api.me
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.api.model.MeDeskVerificationState
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.editableText
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.meJson
import dev.omni.pilot.testing.setOmni
import java.time.Instant
import org.junit.After
import org.junit.Assert.assertEquals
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

    @Before fun setUp() {
        env = TestEnv()
        env.fake.on("GET", "/me", Answer.ok(meJson(phoneRequired = true)))
        env.fake.on(
            "POST", "/auth/phone-challenges",
            Answer.ok("""{"challenge_id":"c1","expires_at":"2026-10-29T10:00:00Z","resend_after":"${Instant.ofEpochMilli(now + 90_000)}"}"""),
        )
    }

    @After fun tearDown() {
        env.close()
    }

    private fun exists(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()

    private fun screen(deskState: MeDeskVerificationState? = null) {
        val vm = PhoneViewModel(
            api = env.fake.api,
            auth = env.auth,
            calls = IdempotentCall(),
            clock = { now },
            pilotBranchId = "b1",
            checker = AdmissionChecker(env.fake.api, IdempotentCall(), "b1") { env.fake.api.me() },
            scope = env.scope,
        )
        rule.setOmni { PhoneScreen(vm, deskState, onSignOut = {}) }
    }

    private fun sendCode() {
        rule.onNodeWithTag("phone-input").performTextClearance()
        rule.onNodeWithTag("phone-input").performTextInput("050-000 9999")
        rule.onNodeWithTag("send-code").performClick()
        rule.waitUntil(5_000) { exists("code-input") }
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
        assertEquals("""{"phone_e164":"+972500009999"}""", env.fake.requestsTo("POST", "/auth/phone-challenges").single().body)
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
        // Desk instead is not offered while the countdown runs.
        assertEquals(false, exists("desk-instead"))
    }

    @Test fun `a declined or expired desk request shows its notice above the number`() {
        screen(MeDeskVerificationState.DECLINED)
        rule.onNodeWithTag("desk-notice").assertTextEquals(hebrew(K.DESK_PENDING_DECLINED))
    }

    @Test fun `an expired desk request shows the expired notice`() {
        screen(MeDeskVerificationState.EXPIRED)
        rule.onNodeWithTag("desk-notice").assertTextEquals(hebrew(K.DESK_PENDING_EXPIRED))
    }
}
