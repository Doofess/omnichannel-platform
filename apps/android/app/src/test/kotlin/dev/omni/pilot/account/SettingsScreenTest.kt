package dev.omni.pilot.account

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsProperties
import dev.omni.pilot.ui.LegalLinks
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.appointments.detail.LocalExternalLinks
import org.junit.Before
import org.junit.Assert.assertNull
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.gate.rolesAt
import dev.omni.pilot.shell.Prefs
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.english
import dev.omni.pilot.testing.hebrew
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
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
class SettingsScreenTest {
    @get:Rule val rule = createComposeRule()
    private val env = TestEnv(SessionStatus.Authenticated("u1"))
    private val file = File(System.getProperty("java.io.tmpdir"), "settings-${UUID.randomUUID()}.preferences_pb")
    private val prefs = Prefs(PreferenceDataStoreFactory.create(scope = env.scope) { file })

    @Before fun cleanNote() = Feedback.clear()

    @After fun tearDown() {
        env.close()
        file.delete()
    }

    private fun typesJson(n: Int) = Answer.ok(
        (1..n).joinToString(",", prefix = """{"types":[""", postfix = "]}") {
            """{"appointment_type_id":"t$it","kind":"trainer_session","name_he":"H$it","name_en":"Session $it","colour":{"key":"blue","source":"default"}}"""
        },
    )

    private fun show(
        staff: List<String>,
        admission: String? = "admitted",
        name: String? = null,
        memberName: String? = null,
        colours: Answer = typesJson(2),
        lang: Lang = Lang.he,
    ) {
        env.fake.on("GET", "/me", Answer.ok(meJson(admission = admission, staff = staff, staffName = name, memberName = memberName)))
        env.fake.on("GET", "/me/colours", colours)
        runBlocking { env.gate.state.first { !it.loading } }
        val me = env.gate.state.value.me!!
        val vm = AccountViewModel(env.fake.api, env.auth, prefs, env.gate, env.scope)
        val coloursVm = AppointmentColoursViewModel(env.fake.api, env.scope)
        val roles = rolesAt(me, env.branchId)
        rule.setOmni(lang) {
            CompositionLocalProvider(LocalExternalLinks provides ExternalLinks { url -> opened += url; linkResult }) { SettingsScreen(vm, coloursVm, me, roles, env.branchId) }
        }
    }

    private val opened = mutableListOf<String>()
    private var linkResult = true

    @Test fun `when no app can open a legal link the note shows and nothing crashes`() {
        linkResult = false
        show(emptyList())
        rule.onNodeWithTag("settings-privacy").performScrollTo().performClick()
        assertEquals(K.COMMON_LINK_UNAVAILABLE, Feedback.message.value)
        Feedback.clear()
        rule.onNodeWithTag("settings-terms").performScrollTo().performClick()
        assertEquals(K.COMMON_LINK_UNAVAILABLE, Feedback.message.value)
    }

    @Test fun `an opened legal link shows no note`() {
        show(emptyList())
        rule.onNodeWithTag("settings-privacy").performScrollTo().performClick()
        assertNull(Feedback.message.value)
    }

    @Test fun `privacy then terms sit above sign out and open their addresses`() {
        show(emptyList())
        // positionInRoot is not clipped to the viewport, so a row scrolled out of view still compares by its real place.
        fun y(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().positionInRoot.y
        assertTrue(y("settings-privacy") < y("settings-terms"))
        assertTrue(y("settings-terms") < y("sign-out"))
        rule.onNodeWithTag("settings-privacy").performScrollTo().performClick()
        rule.onNodeWithTag("settings-terms").performScrollTo().performClick()
        assertEquals(listOf(LegalLinks.PRIVACY, LegalLinks.TERMS), opened)
    }

    private fun has(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()

    private fun top(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot.top

    private fun roleLine() = rule.onNodeWithTag("account-role")

    @Test fun `the title bar shows the Settings icon`() {
        show(emptyList())
        rule.onNodeWithTag("title-icon").assertExists()
    }

    @Test fun `shows the verified phone LTR, the theme chips, the language chips, the form chips and sign out`() {
        show(emptyList())
        val phone = rule.onNodeWithTag("phone").fetchSemanticsNode().config[SemanticsProperties.Text].joinToString("") { it.text }
        assertTrue(phone, phone.contains(0x2066.toChar() + "050-123-4567" + 0x2069.toChar()))
        for (t in listOf("theme-light", "theme-dark", "theme-system", "lang-he", "lang-en", "form-masculine", "form-feminine", "form-neutral", "sign-out")) {
            rule.onNodeWithTag(t).assertExists()
        }
    }

    @Test fun `the appearance chips show a sun, a moon and a phone`() {
        show(emptyList())
        for (t in listOf("theme-light-icon", "theme-dark-icon", "theme-system-icon")) {
            rule.onNodeWithTag(t, useUnmergedTree = true).assertExists()
        }
    }

    @Test fun `the language chips have no icons`() {
        show(emptyList())
        for (t in listOf("lang-he-icon", "lang-en-icon")) {
            rule.onNodeWithTag(t, useUnmergedTree = true).assertDoesNotExist()
        }
    }

    @Test fun `the title reads the Settings string in Hebrew and in English`() {
        show(emptyList())
        assertTrue(rule.onAllNodesWithText(hebrew(K.SETTINGS_TITLE)).fetchSemanticsNodes().isNotEmpty())
    }

    @Test fun `the title reads the Settings string in English`() {
        show(emptyList(), lang = Lang.en)
        assertTrue(rule.onAllNodesWithText(english(K.SETTINGS_TITLE)).fetchSemanticsNodes().isNotEmpty())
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

    @Test fun `a manager with one role and a display name sees the name and the role and no role buttons`() {
        show(listOf("manager"), admission = null, name = "Dana Levi")
        rule.onNodeWithTag("account-name").assertTextEquals("Dana Levi")
        roleLine().assertTextEquals(hebrew(K.ACCOUNT_ROLE_MANAGER))
        assertTrue(!has("role-manager") && !has("role-member"))
    }

    @Test fun `a holder of two roles sees the acting role and after a tap on the other role the line reads it`() {
        show(listOf("trainer", "consultant"), admission = null)
        roleLine().assertTextEquals(hebrew(K.ACCOUNT_ROLE_CONSULTANT))
        rule.onNodeWithTag("role-trainer").performScrollTo().performClick()
        rule.waitUntil(5_000) { runBlocking { prefs.actingRole.first() } == ActingRole.trainer }
        rule.waitForIdle()
        roleLine().assertTextEquals(hebrew(K.ACCOUNT_ROLE_TRAINER))
    }

    @Test fun `a trainer acting as the member sees the member role on the line`() {
        show(listOf("trainer"))
        rule.onNodeWithTag("role-member").performScrollTo().performClick()
        rule.waitUntil(5_000) { runBlocking { prefs.actingRole.first() } == ActingRole.member }
        rule.waitForIdle()
        roleLine().assertTextEquals(hebrew(K.ACCOUNT_ROLE_MEMBER))
    }

    @Test fun `a member with a member display name sees it and no role line`() {
        show(emptyList(), memberName = "Dana Levi")
        rule.onNodeWithTag("account-name").assertTextEquals("Dana Levi")
        assertTrue(!has("account-role"))
    }

    @Test fun `a person who is only a member sees neither the name nor the role line and has the phone`() {
        show(emptyList())
        assertTrue(!has("account-name"))
        assertTrue(!has("account-role"))
        assertTrue(has("phone"))
    }

    @Test fun `a staff member whose display name is null or blank has no name node and still has the role line`() {
        show(listOf("manager"), admission = null, name = null)
        assertTrue(!has("account-name"))
        assertTrue(has("account-role"))
    }

    @Test fun `a blank display name shows no name node`() {
        show(listOf("manager"), admission = null, name = "  ")
        assertTrue(!has("account-name"))
        assertTrue(has("account-role"))
    }

    @Test fun `the colour rows are on the screen with no navigation and there is no colours link`() {
        show(emptyList())
        rule.waitUntil(5_000) { has("type-colour-t1") }
        assertTrue(!has("colours-link"))
    }

    // A tall window: the bounds of a node scrolled out of the window read as empty.
    @Config(sdk = [35], qualifiers = "w400dp-h2400dp")
    @Test fun `top to bottom the order is the phone, the display section, the colours section and sign out`() {
        show(emptyList())
        rule.waitUntil(5_000) { has("type-colour-t1") }
        val order = listOf("phone", "settings-display", "theme-light", "lang-he", "settings-colours", "type-colour-t1", "sign-out").map { it to top(it) }
        for ((a, b) in order.zipWithNext()) assertTrue("${a.first} (${a.second}) is above ${b.first} (${b.second})", a.second < b.second)
    }

    @Test fun `a failed colours read shows retry and sign out is still there and works`() {
        show(emptyList(), colours = Answer.problem(500, "INTERNAL"))
        rule.waitUntil(5_000) { has("colours-retry") }
        rule.onNodeWithTag("sign-out").performScrollTo().performClick()
        rule.waitUntil(5_000) { env.gateway.calls.contains("signOutLocal") }
        assertEquals(SessionStatus.NotAuthenticated, env.gateway.status.value)
    }

    @Test fun `with twelve appointment types sign out is reached by scrolling and works`() {
        show(emptyList(), colours = typesJson(12))
        rule.waitUntil(5_000) { has("type-colour-t12") }
        rule.onNodeWithTag("sign-out").performScrollTo().performClick()
        rule.waitUntil(5_000) { env.gateway.calls.contains("signOutLocal") }
        assertEquals(SessionStatus.NotAuthenticated, env.gateway.status.value)
    }

    @Test fun `sign out calls AuthRepository signOut`() {
        show(emptyList())
        rule.onNodeWithTag("sign-out").performScrollTo().performClick()
        rule.waitUntil(5_000) { env.gateway.calls.contains("signOutLocal") }
        assertEquals(SessionStatus.NotAuthenticated, env.gateway.status.value)
    }
}
