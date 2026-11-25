package dev.omni.pilot.branch

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import dev.omni.pilot.api.model.TeamMember
import dev.omni.pilot.api.model.TeamMemberRole
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import okhttp3.OkHttpClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class TeamListTest {
    @get:Rule val rule = createComposeRule()
    private val images = RemoteImages(OkHttpClient())

    private fun member(id: String, name: String, vararg roles: String) =
        TeamMember(id, name, roles.map { TeamMemberRole(it) }, null)

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private fun shown(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun show(
        state: TeamState,
        lang: Lang = Lang.he,
        onOpen: (String) -> Unit = {},
        onRetry: () -> Unit = {},
    ) = rule.setOmni(lang) {
        Column(Modifier.verticalScroll(rememberScrollState())) { TeamList(state, lang, images, onOpen, onRetry, {}) }
    }

    private fun rowIds(): List<String> = rule.onAllNodes(
        SemanticsMatcher("a team row") { it.config.getOrNull(SemanticsProperties.TestTag)?.startsWith("team-row-") == true },
    ).fetchSemanticsNodes().map { it.config[SemanticsProperties.TestTag].removePrefix("team-row-") }

    @Test fun `rows are sorted by display name with the Hebrew collator`() {
        show(TeamState.Ready(listOf(member("s1", "תמר", "trainer"), member("s2", "אבי", "trainer"), member("s3", "גיל", "consultant"))))
        assertEquals(listOf("s2", "s3", "s1"), rowIds())
    }

    @Test fun `a two-role row shows both role words joined, an unknown role shows none`() {
        show(TeamState.Ready(listOf(member("s1", "אבי", "trainer", "consultant"), member("s2", "דנה", "receptionist"))))
        assertTrue(shown(hebrew("team.role.trainer")))
        assertTrue(shown(hebrew("team.role.consultant")))
        assertEquals("אימונים", hebrew("team.role.trainer"))
        assertEquals("ייעוץ", hebrew("team.role.consultant"))
        // Each word has its icon; the receptionist is still dropped, with no icon and no line.
        assertTrue(exists("role-icon-trainer") && exists("role-icon-consultant"))
        assertFalse(exists("role-icon-receptionist"))
        assertFalse(exists("team-roles-s2"))
        assertTrue(exists("team-roles-s1"))
    }

    @Test fun `an empty team shows the empty text`() {
        show(TeamState.Ready(emptyList()))
        assertTrue(shown(hebrew("team.empty")))
    }

    @Test fun `a failure shows the error text and Try again calls onRetry`() {
        var retried = 0
        show(TeamState.Failed("RATE_LIMITED"), onRetry = { retried++ })
        assertTrue(shown(resolveError("RATE_LIMITED", StringContext(Lang.he, Form.slash))))
        assertTrue(shown(hebrew("common.retry")))
        rule.onNodeWithTag("team-retry").performClick()
        assertEquals(1, retried)
    }

    @Test fun `tapping a row opens that member`() {
        var opened: String? = null
        show(TeamState.Ready(listOf(member("s1", "אבי", "trainer"))), onOpen = { opened = it })
        rule.onNodeWithTag("team-row-s1").performClick()
        assertEquals("s1", opened)
    }

    @Test fun `a tappable row reads the name, then each role word with its separator, as one stop`() {
        show(TeamState.Ready(listOf(member("s1", "אבי", "trainer", "consultant"))))
        val node = rule.onNodeWithTag("team-row-s1").fetchSemanticsNode()
        val texts = node.config.getOrNull(SemanticsProperties.Text)!!.map { it.text }
        assertEquals(listOf("א", "אבי", hebrew("team.role.trainer"), "·", hebrew("team.role.consultant")), texts)
    }
}
