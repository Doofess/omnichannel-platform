package dev.omni.pilot.onboarding

import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import dev.omni.pilot.api.me
import dev.omni.pilot.api.model.MeDeskVerification
import dev.omni.pilot.api.model.MeDeskVerificationState
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.meJson
import dev.omni.pilot.testing.setOmni
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class DeskPendingScreenTest {
    @get:Rule val rule = createComposeRule()
    private lateinit var env: TestEnv

    @Before fun setUp() {
        env = TestEnv()
        env.fake.on("GET", "/me", Answer.ok(meJson(phoneRequired = true)))
    }

    @After fun tearDown() {
        env.close()
    }

    private fun exists(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()

    private fun show(desk: MeDeskVerification?) {
        val vm = DeskPendingViewModel(env.fake.api, IdempotentCall()) { env.fake.api.me() }
        rule.setOmni { DeskPendingScreen(vm, desk, onSignOut = {}) }
    }

    private val open = MeDeskVerification(
        state = MeDeskVerificationState.OPEN,
        branch_id = "b1",
        phone_e164 = "+972500009999",
        requested_at = "2026-10-29T08:00:00Z",
        reference = "A1B2C3",
    )

    @Test fun `open shows the reference and the withdraw button`() {
        show(open)
        assertEquals(true, exists("desk-reference"))
        // The reference is an LTR isolate inside the Hebrew line.
        rule.onNodeWithTag("desk-reference").assertTextEquals("⁦A1B2C3⁩")
        rule.onNodeWithTag("desk-phone").assertTextEquals("⁦+972500009999⁩")
        rule.onNodeWithTag("desk-use-code").assertTextEquals(hebrew(K.DESK_PENDING_USE_CODE))
        rule.onNodeWithTag("desk-check-again").assertTextEquals(hebrew(K.DESK_PENDING_CHECK_AGAIN))
    }

    @Test fun `declined shows its text and the use-code button`() {
        show(MeDeskVerification(state = MeDeskVerificationState.DECLINED))
        rule.onNodeWithTag("desk-notice").assertTextEquals(hebrew(K.DESK_PENDING_DECLINED))
        rule.onNodeWithTag("desk-use-code").assertTextEquals(hebrew(K.DESK_PENDING_USE_CODE))
        assertEquals(false, exists("desk-reference"))
    }

    @Test fun `expired shows its text and the use-code button`() {
        show(MeDeskVerification(state = MeDeskVerificationState.EXPIRED))
        rule.onNodeWithTag("desk-notice").assertTextEquals(hebrew(K.DESK_PENDING_EXPIRED))
        rule.onNodeWithTag("desk-use-code").assertTextEquals(hebrew(K.DESK_PENDING_USE_CODE))
    }

    @Test fun `the use-code button withdraws the request, then reads me`() {
        env.fake.on("POST", "/auth/desk-verification/withdraw", Answer.ok("""{"state":"withdrawn"}"""))
        show(open)
        rule.onNodeWithTag("desk-use-code").performClick()
        rule.waitUntil(5_000) { env.fake.routes.size >= 2 }
        assertEquals(listOf("POST /auth/desk-verification/withdraw", "GET /me"), env.fake.routes)
    }

    @Test fun `check again reads me`() {
        show(open)
        rule.onNodeWithTag("desk-check-again").performClick()
        rule.waitUntil(5_000) { env.fake.routes.isNotEmpty() }
        assertEquals(listOf("GET /me"), env.fake.routes)
    }
}
