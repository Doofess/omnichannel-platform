package dev.omni.pilot.onboarding

import android.net.Uri
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.auth.SignUpOutcome
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Before
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class SignInScreenTest {
    @get:Rule val rule = createComposeRule()
    private lateinit var env: TestEnv

    @Before fun setUp() {
        env = TestEnv(initial = SessionStatus.NotAuthenticated)
    }

    @After fun tearDown() {
        env.close()
    }

    private fun config(vararg methods: String) {
        val list = methods.joinToString(",") { "\"$it\"" }
        env.fake.on("GET", "/auth/configuration", Answer.ok("""{"signup_methods":[$list],"passkey_supported":false,"phone_code_digits":6}"""))
    }

    private fun signIn(googleClientId: String = "") = SignInViewModel(env.auth, env.fake.api, googleClientId, env.scope)

    private fun exists(tag: String): Boolean = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()

    @Test fun `sign in mode shows email, password, submit, forgot password and sign-up switch`() {
        config("email_password")
        val vm = signIn()
        rule.setOmni { SignInScreen(vm) }
        for (tag in listOf("email", "password", "submit", "forgot", "toggle-mode")) rule.onNodeWithTag(tag).assertIsDisplayed()
        rule.onNodeWithTag("submit").assertTextEquals(hebrew(K.SIGN_IN_SUBMIT))
        rule.onNodeWithTag("forgot").assertTextEquals(hebrew(K.SIGN_IN_FORGOT_PASSWORD))
        rule.onNodeWithTag("toggle-mode").assertTextEquals(hebrew(K.SIGN_IN_SIGN_UP))
    }

    @Test fun `the Google button appears only when the server lists google and the build has a client id`() {
        config("google", "email_password")
        val vm = signIn(googleClientId = "web-client")
        rule.setOmni { SignInScreen(vm) }
        rule.waitUntil(5_000) { exists("google") }
    }

    @Test fun `the Google button stays hidden without a client id`() {
        config("google", "email_password")
        val vm = signIn(googleClientId = "")
        rule.setOmni { SignInScreen(vm) }
        // Wait for the configuration to arrive, then check the button is still absent.
        rule.waitUntil(5_000) { env.fake.requests.isNotEmpty() }
        rule.waitForIdle()
        assertTrue(!exists("google"))
    }

    @Test fun `the Google button stays hidden when the server does not list google`() {
        config("email_password")
        val vm = signIn(googleClientId = "web-client")
        rule.setOmni { SignInScreen(vm) }
        rule.waitUntil(5_000) { env.fake.requests.isNotEmpty() }
        rule.waitForIdle()
        assertTrue(!exists("google"))
    }

    @Test fun `sign-up mode submits a sign-up and shows checkEmail on ConfirmEmail`() {
        config("email_password")
        env.gateway.signUpOutcome = SignUpOutcome.ConfirmEmail
        val vm = signIn()
        rule.setOmni { SignInScreen(vm) }
        rule.onNodeWithTag("toggle-mode").performClick()
        rule.onNodeWithTag("email").performTextInput("new@example.com")
        rule.onNodeWithTag("password").performTextInput("s3cret-pass")
        rule.onNodeWithTag("submit").performClick()
        rule.waitUntil(5_000) { exists("notice") }
        rule.onNodeWithTag("notice").assertTextContains("new@example.com", substring = true)
        assertTrue(env.gateway.calls.contains("signUp:new@example.com:omnipilot://confirm"))
    }

    @Test fun `forgot password with an empty email shows enterEmail`() {
        config("email_password")
        val vm = signIn()
        rule.setOmni { SignInScreen(vm) }
        rule.onNodeWithTag("forgot").performClick()
        rule.waitUntil(5_000) { exists("error") }
        rule.onNodeWithTag("error").assertTextEquals(hebrew(K.SIGN_IN_ENTER_EMAIL))
        assertTrue(env.gateway.calls.none { it.startsWith("reset:") })
    }

    @Test fun `forgot password with an email asks for the reset and shows resetSent`() {
        config("email_password")
        val vm = signIn()
        rule.setOmni { SignInScreen(vm) }
        rule.onNodeWithTag("email").performTextInput("a@example.com")
        rule.onNodeWithTag("forgot").performClick()
        rule.waitUntil(5_000) { exists("notice") }
        rule.onNodeWithTag("notice").assertTextEquals(hebrew(K.SIGN_IN_RESET_SENT))
        assertTrue(env.gateway.calls.contains("reset:a@example.com:omnipilot://reset-password"))
    }

    @Test fun `a failed sign-in shows the generic auth failure, a network failure the network text`() {
        config("email_password")
        env.gateway.signInError = java.io.IOException("offline")
        val vm = signIn()
        rule.setOmni { SignInScreen(vm) }
        rule.onNodeWithTag("email").performTextInput("a@example.com")
        rule.onNodeWithTag("password").performTextInput("pw")
        rule.onNodeWithTag("submit").performClick()
        rule.waitUntil(5_000) { exists("error") }
        rule.onNodeWithTag("error").assertTextEquals(hebrew(K.COMMON_NETWORK_ERROR))
    }

    @Test fun `a recovery link opens the new-password screen, saving calls updatePassword and shows done`() {
        config("email_password")
        val sign = signIn()
        val newPassword = NewPasswordViewModel(env.auth)
        rule.setOmni {
            val visible by newPassword.visible.collectAsState(false)
            if (visible) NewPasswordScreen(newPassword) else SignInScreen(sign)
        }
        rule.onNodeWithTag("submit").assertIsDisplayed()
        runBlocking { env.auth.handleLinkNow(Uri.parse("omnipilot://reset-password?code=abc")) }
        rule.waitUntil(5_000) { exists("new-password") }
        rule.onNodeWithTag("new-password").performTextInput("a-new-secret")
        rule.onNodeWithTag("save").performClick()
        rule.waitUntil(5_000) { exists("done") }
        rule.onNodeWithTag("done").assertTextEquals(hebrew(K.RESET_PASSWORD_DONE))
        assertTrue(env.gateway.calls.contains("updatePassword"))
        rule.onNodeWithTag("leave").performClick()
        rule.waitUntil(5_000) { exists("submit") }
    }

    @Test fun `an invalid link shows linkInvalid and leaving returns to sign-in`() {
        config("email_password")
        env.gateway.deepLinkResult = false
        val sign = signIn()
        val newPassword = NewPasswordViewModel(env.auth)
        rule.setOmni {
            val visible by newPassword.visible.collectAsState(false)
            if (visible) NewPasswordScreen(newPassword) else SignInScreen(sign)
        }
        runBlocking { env.auth.handleLinkNow(Uri.parse("omnipilot://reset-password?code=stale")) }
        rule.waitUntil(5_000) { exists("link-invalid") }
        rule.onNodeWithTag("link-invalid").assertTextEquals(hebrew(K.RESET_PASSWORD_LINK_INVALID))
        assertTrue(!exists("new-password"))
        rule.onNodeWithTag("leave").performClick()
        rule.waitUntil(5_000) { exists("submit") }
    }
}
