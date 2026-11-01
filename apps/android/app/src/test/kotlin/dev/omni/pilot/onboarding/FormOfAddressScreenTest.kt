package dev.omni.pilot.onboarding

import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.meJson
import dev.omni.pilot.testing.setOmni
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class FormOfAddressScreenTest {
    @get:Rule val rule = createComposeRule()
    private lateinit var env: TestEnv
    private val preferences = Answer.ok("""{"language":"he","form_of_address":"feminine","version":4,"updated_at":"2026-10-29T08:00:00Z"}""")

    @Before fun setUp() {
        env = TestEnv()
    }

    @After fun tearDown() {
        env.close()
    }

    private fun exists(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()

    private fun show() {
        runBlocking { env.gate.refreshMe() }
        val vm = FormOfAddressViewModel(env.fake.api, IdempotentCall(), env.gate)
        rule.setOmni { FormOfAddressScreen(vm, onSignOut = {}) }
    }

    @Test fun `three choices, choosing feminine PUTs form_of_address feminine with expected_version from me`() {
        env.fake.on("GET", "/me", Answer.ok(meJson(version = 3, profileRequired = true)))
        env.fake.on("PUT", "/me/signup-profile", preferences)
        show()
        for (tag in listOf("form-masculine", "form-feminine", "form-neutral")) rule.onNodeWithTag(tag).assertTextEquals(
            hebrew(
                when (tag) {
                    "form-masculine" -> K.FORM_OF_ADDRESS_MASCULINE
                    "form-feminine" -> K.FORM_OF_ADDRESS_FEMININE
                    else -> K.FORM_OF_ADDRESS_PREFER_NOT_TO_SAY
                },
            ),
        )
        rule.onNodeWithTag("form-feminine").performClick()
        rule.waitUntil(5_000) { env.fake.requestsTo("PUT", "/me/signup-profile").isNotEmpty() }
        assertEquals(
            """{"form_of_address":"feminine","expected_version":3}""",
            env.fake.requestsTo("PUT", "/me/signup-profile").single().body,
        )
        // The gate reads the account again, so it can move on.
        rule.waitUntil(5_000) { env.fake.requestsTo("GET", "/me").size >= 2 }
    }

    @Test fun `VERSION_CONFLICT re-reads me and resends with the fresh account_version`() {
        var version = 3
        env.fake.on("GET", "/me") { Answer.ok(meJson(version = version, profileRequired = true)) }
        var puts = 0
        env.fake.on("PUT", "/me/signup-profile") {
            puts += 1
            if (puts == 1) {
                version = 4
                Answer.problem(409, "VERSION_CONFLICT", "\"current_version\":4")
            } else {
                preferences
            }
        }
        show()
        rule.onNodeWithTag("form-masculine").performClick()
        rule.waitUntil(5_000) { env.fake.requestsTo("PUT", "/me/signup-profile").size == 2 }
        val bodies = env.fake.requestsTo("PUT", "/me/signup-profile").map { it.body }
        assertEquals("""{"form_of_address":"masculine","expected_version":3}""", bodies[0])
        assertEquals("""{"form_of_address":"masculine","expected_version":4}""", bodies[1])
        rule.waitForIdle()
        assertEquals(false, exists("error"))
    }

    @Test fun `any other failure shows its error text and stays on the screen`() {
        env.fake.on("GET", "/me", Answer.ok(meJson(version = 3, profileRequired = true)))
        env.fake.on("PUT", "/me/signup-profile", Answer.problem(500, "TEMPORARILY_UNAVAILABLE"))
        show()
        rule.onNodeWithTag("form-neutral").performClick()
        rule.waitUntil(5_000) { exists("error") }
    }
}
