package dev.omni.pilot.onboarding

import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import dev.omni.pilot.api.me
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
class PendingScreenTest {
    @get:Rule val rule = createComposeRule()
    private lateinit var env: TestEnv

    @Before fun setUp() {
        env = TestEnv()
        env.fake.on("GET", "/me", Answer.ok(meJson(admission = "pending")))
    }

    @After fun tearDown() {
        env.close()
    }

    private fun exists(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()

    private fun admission(state: String, url: String?) =
        Answer.ok("""{"state":"$state","branch_whatsapp_url":${if (url == null) "null" else "\"$url\""}}""")

    private fun show() {
        val checker = AdmissionChecker(env.fake.api, IdempotentCall(), "b1") { env.fake.api.me() }
        val vm = PendingViewModel(checker, clock = { 1_700_000_000_000L }, scope = env.scope)
        rule.setOmni { PendingScreen(vm, onSignOut = {}) }
    }

    @Test fun `check again posts an admission check then reads me`() {
        env.fake.on("POST", "/me/admission-checks", admission("pending", null))
        show()
        rule.onNodeWithTag("check-again").performClick()
        rule.waitUntil(5_000) { env.fake.routes.size >= 2 }
        assertEquals(listOf("POST /me/admission-checks", "GET /me"), env.fake.routes)
        assertEquals("""{"branch_id":"b1"}""", env.fake.requestsTo("POST", "/me/admission-checks").single().body)
        rule.waitUntil(5_000) { exists("still-pending") }
        rule.onNodeWithTag("still-pending").assertTextEquals(hebrew(K.PENDING_STILL_PENDING))
    }

    @Test fun `the WhatsApp button shows only for an https branch_whatsapp_url`() {
        env.fake.on("POST", "/me/admission-checks", admission("pending", "https://wa.me/972500000000"))
        show()
        assertEquals(false, exists("whatsapp"))
        rule.onNodeWithTag("check-again").performClick()
        rule.waitUntil(5_000) { exists("whatsapp") }
        rule.onNodeWithTag("whatsapp").assertTextEquals(hebrew(K.PENDING_WHATSAPP))
    }

    @Test fun `an http or missing url hides the WhatsApp button`() {
        env.fake.on("POST", "/me/admission-checks", admission("pending", "http://wa.me/972500000000"))
        show()
        rule.onNodeWithTag("check-again").performClick()
        rule.waitUntil(5_000) { exists("still-pending") }
        assertEquals(false, exists("whatsapp"))
    }

    @Test fun `no url at all hides the WhatsApp button`() {
        env.fake.on("POST", "/me/admission-checks", admission("pending", null))
        show()
        rule.onNodeWithTag("check-again").performClick()
        rule.waitUntil(5_000) { exists("still-pending") }
        assertEquals(false, exists("whatsapp"))
    }

    @Test fun `RATE_LIMITED on check again shows a countdown`() {
        env.fake.on("POST", "/me/admission-checks", Answer.problem(429, "RATE_LIMITED", "\"retry_after_seconds\":30"))
        show()
        rule.onNodeWithTag("check-again").performClick()
        rule.waitUntil(5_000) { exists("countdown") }
        rule.onNodeWithTag("countdown").assertTextEquals(hebrew(K.COMMON_TRY_AGAIN_IN, "seconds" to 30))
    }
}
