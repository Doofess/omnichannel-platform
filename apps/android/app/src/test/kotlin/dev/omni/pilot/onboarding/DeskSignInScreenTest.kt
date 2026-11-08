package dev.omni.pilot.onboarding

import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.meJson
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.testing.testDeskTickets
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class DeskSignInScreenTest {
    @get:Rule val rule = createComposeRule()
    private lateinit var env: TestEnv
    private lateinit var store: DeskTicketStore
    private val ticket = DeskTicket(
        pickupToken = "fake-pickup-token-for-tests",
        reference = "A1B2C3",
        phone = "+972509700001",
        expiresAt = "2026-11-08T10:00:00Z",
    )

    @Before fun setUp() {
        env = TestEnv(SessionStatus.NotAuthenticated)
        env.fake.on("GET", "/me", Answer.ok(meJson()))
        env.fake.on("POST", "/auth/desk-sign-in/status", Answer.ok("""{"state":"open"}"""))
        env.fake.on("POST", "/auth/desk-sign-in/withdraw", Answer.ok("""{"state":"withdrawn"}"""))
        store = testDeskTickets()
        store.save(ticket)
    }

    @After fun tearDown() {
        env.close()
    }

    private fun exists(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()

    private fun show(reason: String? = null): DeskSignInModel {
        val checker = AdmissionChecker(env.fake.api, IdempotentCall(), "b1") { env.gate.refreshMe() }
        val model = DeskSignInModel(
            api = env.fake.api,
            store = store,
            installationId = { "11111111-2222-4333-8444-555555555555" },
            pilotBranchId = "b1",
            finisher = SignInFinisher(env.auth, checker, env.gate, env.scope),
            scope = env.scope,
            io = Dispatchers.Unconfined,
        )
        if (reason != null) {
            env.fake.on(
                "POST", "/auth/desk-sign-in",
                Answer.ok("""{"reference":"A1B2C3","pickup_token":"fake-pickup-token-for-tests","expires_at":"2026-11-08T10:00:00Z"}"""),
            )
            runBlocking { model.open(ticket.phone, reason) }
        }
        rule.setOmni { DeskSignInScreen(model) }
        return model
    }

    @Test fun `it shows the reference and the phone as left to right isolates`() {
        show()
        rule.onNodeWithTag("desk-reference").assertTextEquals("⁦A1B2C3⁩")
        rule.onNodeWithTag("desk-phone").assertTextEquals("⁦+972509700001⁩")
    }

    @Test fun `it sends a status call after it starts`() {
        show()
        rule.waitUntil(5_000) { env.fake.requestsTo("POST", "/auth/desk-sign-in/status").isNotEmpty() }
        assertEquals("""{"pickup_token":"fake-pickup-token-for-tests"}""", env.fake.requestsTo("POST", "/auth/desk-sign-in/status").first().body)
    }

    @Test fun `desk-use-code withdraws`() {
        val model = show()
        rule.onNodeWithTag("desk-use-code").performClick()
        rule.waitUntil(5_000) { env.fake.requestsTo("POST", "/auth/desk-sign-in/withdraw").isNotEmpty() }
        rule.waitUntil(5_000) { model.state.value.ticket == null }
        assertNull(store.load())
    }

    @Test fun `the reason banner shows the DESK_SIGN_IN_REQUIRED text`() {
        show(reason = "DESK_SIGN_IN_REQUIRED")
        val expected = Strings.errorMessage("DESK_SIGN_IN_REQUIRED", StringContext(Lang.he, Form.slash))!!
        assertTrue(exists("desk-reason"))
        rule.onNodeWithTag("desk-reason").assertTextEquals(expected)
    }

    @Test fun `with no reason there is no reason banner`() {
        show()
        assertEquals(false, exists("desk-reason"))
    }
}
