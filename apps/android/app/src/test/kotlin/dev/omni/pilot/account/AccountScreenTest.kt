package dev.omni.pilot.account

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.gate.rolesAt
import dev.omni.pilot.shell.Prefs
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.meJson
import dev.omni.pilot.testing.setOmni
import java.io.File
import java.util.UUID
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
class AccountScreenTest {
    @get:Rule val rule = createComposeRule()
    private val env = TestEnv(SessionStatus.Authenticated("u1"))
    private val file = File(System.getProperty("java.io.tmpdir"), "acct-${UUID.randomUUID()}.preferences_pb")
    private val prefs = Prefs(PreferenceDataStoreFactory.create(scope = env.scope) { file })

    @After fun tearDown() {
        env.close()
        file.delete()
    }

    private var coloursOpened = 0

    private fun show(staff: List<String>) {
        env.fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", staff = staff)))
        runBlocking { env.gate.state.first { !it.loading } }
        val me = env.gate.state.value.me!!
        val vm = AccountViewModel(env.fake.api, env.auth, prefs, env.gate, env.scope)
        val roles = rolesAt(me, env.branchId)
        rule.setOmni { AccountScreen(vm, me, roles, onColours = { coloursOpened++ }) }
    }

    private fun has(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()

    @Test fun `shows the verified phone LTR, the theme chips, the language chips, the form chips and sign out`() {
        show(emptyList())
        val phone = rule.onNodeWithTag("phone").fetchSemanticsNode().config[SemanticsProperties.Text].joinToString("") { it.text }
        assertTrue(phone, phone.contains(0x2066.toChar() + "+972501234567" + 0x2069.toChar()))
        for (t in listOf("theme-light", "theme-dark", "theme-system", "lang-he", "lang-en", "form-masculine", "form-feminine", "form-neutral", "sign-out")) {
            rule.onNodeWithTag(t).assertExists()
        }
    }

    @Test fun `the role chips show only when the account holds more than one role at the pilot branch`() {
        show(emptyList())
        assertTrue(!has("role-member"))
    }

    @Test fun `the role chips show for an account with several roles and a tap stores the choice`() {
        show(listOf("trainer"))
        rule.onNodeWithTag("role-member").assertExists()
        rule.onNodeWithTag("role-trainer").performScrollTo().performClick()
        rule.waitUntil(5_000) { runBlocking { prefs.actingRole.first() } == ActingRole.trainer }
    }

    private fun coloursLinkOpens(staff: List<String>) {
        show(staff)
        rule.onNodeWithTag("colours-link").performScrollTo().performClick()
        assertEquals(1, coloursOpened)
    }

    @Test fun `a member's appointment colours link opens the colours screen`() = coloursLinkOpens(emptyList())

    @Test fun `a staff account's appointment colours link opens the colours screen`() = coloursLinkOpens(listOf("trainer"))

    @Test fun `sign out calls AuthRepository signOut`() {
        show(emptyList())
        rule.onNodeWithTag("sign-out").performScrollTo().performClick()
        rule.waitUntil(5_000) { env.gateway.calls.contains("signOutLocal") }
        assertEquals(SessionStatus.NotAuthenticated, env.gateway.status.value)
    }
}
