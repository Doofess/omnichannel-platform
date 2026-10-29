package dev.omni.pilot.shell

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.LayoutDirection
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.english
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.meJson
import java.io.File
import java.util.UUID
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

    private fun services(initial: SessionStatus): AppServices {
        val e = TestEnv(initial).also { env = it }
        val prefs = Prefs(PreferenceDataStoreFactory.create(scope = e.scope) { file })
        return AppServices(
            api = e.fake.api, auth = e.auth, gate = e.gate, prefs = prefs,
            pilotBranchId = e.branchId, googleClientId = "", scope = e.scope, clock = { 0L },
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
}

private fun ComposeContentTestRule.onAllTags(tag: String): Boolean = onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()
