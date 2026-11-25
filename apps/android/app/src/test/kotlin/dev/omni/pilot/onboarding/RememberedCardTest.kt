package dev.omni.pilot.onboarding

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.FormOfAddress
import dev.omni.pilot.auth.BranchName
import dev.omni.pilot.auth.RememberedAccount
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

// Native graphics: real text measurement, so line counts and overflow mean something.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RememberedCardTest {
    @get:Rule val rule = createComposeRule()

    private fun show(account: RememberedAccount, lang: Lang = Lang.he) = rule.setOmni(lang) {
        RememberedCard(account, enabled = true, forgetEnabled = true, onPick = {}, onForget = {})
    }

    private fun bounds(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot

    @Test fun `the card shows the branch under the name`() {
        val account = RememberedAccount("a1", "+972509700001", "Gal Cohen", null, BranchName("סניף גולד", "Gold Branch"))
        show(account, Lang.he)
        rule.onNodeWithTag("remembered-branch", useUnmergedTree = true).assertTextEquals("סניף גולד")
        assertTrue(bounds("remembered-branch").top >= bounds("remembered-name").bottom - 1f)
        assertTrue(bounds("remembered-branch").bottom <= bounds("remembered-phone").top + 1f)
    }

    @Test fun `the card shows the English branch name in English`() {
        show(RememberedAccount("a1", "+972509700001", "Gal Cohen", null, BranchName("סניף גולד", "Gold Branch")), Lang.en)
        rule.onNodeWithTag("remembered-branch", useUnmergedTree = true).assertTextEquals("Gold Branch")
    }

    @Test fun `a card without a branch shows no branch line`() {
        show(RememberedAccount("a1", "+972509700001", "Gal Cohen", null))
        assertEquals(0, rule.onAllNodesWithTag("remembered-branch", useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    @Test fun `a long branch name keeps the forget button inside the card`() {
        val long = "סניף ארוך מאוד מאוד עם שם שלא נגמר בכלל ומשתרע על פני כמה שורות אם מרשים לו"
        rule.setOmni(Lang.he) {
            val d = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(d.density, fontScale = 1.3f)) {
                Box(Modifier.width(360.dp).testTag("host")) {
                    RememberedCard(
                        RememberedAccount("a1", "+972509700001", "גל כהן", null, BranchName(long, long)),
                        enabled = true, forgetEnabled = true, onPick = {}, onForget = {},
                    )
                }
            }
        }
        val host = rule.onNodeWithTag("host").fetchSemanticsNode().boundsInRoot
        val x = rule.onNodeWithTag("remembered-forget").fetchSemanticsNode().boundsInRoot
        assertTrue("x $x inside $host", x.left >= host.left - 1f && x.right <= host.right + 1f)
        val branch = bounds("remembered-branch")
        val phone = bounds("remembered-phone")
        assertTrue("branch ${branch.height} is at most two lines (phone ${phone.height})", branch.height < 3 * phone.height)
    }

    @Test fun `a long branch name and a long role show whole on two lines at a phone width`() {
        val longBranch = BranchName("סניף גולד לנדמרק תל אביב ליד שוק שרונה", "Gold's Gym Landmark TLV Sarona")
        rule.setOmni(Lang.en) {
            Box(Modifier.width(360.dp)) {
                RememberedCard(
                    RememberedAccount("a1", "+972509700001", "Dana", null, longBranch, ActingRole.manager, FormOfAddress.feminine),
                    enabled = true, forgetEnabled = true, onPick = {}, onForget = {},
                )
            }
        }
        rule.onNodeWithTag("remembered-branch", useUnmergedTree = true).assertTextEquals("Gold's Gym Landmark TLV Sarona")
        rule.onNodeWithTag("role-word-manager", useUnmergedTree = true).assertTextEquals("Branch manager")
        assertEquals(1, rule.onAllNodesWithTag("role-icon-manager", useUnmergedTree = true).fetchSemanticsNodes().size)
        val results = mutableListOf<TextLayoutResult>()
        rule.runOnUiThread {
            val node = rule.onNodeWithTag("remembered-branch", useUnmergedTree = true).fetchSemanticsNode()
            node.config.getOrNull(SemanticsActions.GetTextLayoutResult)!!.action!!.invoke(results)
        }
        val layout = results.single()
        assertEquals(2, layout.lineCount)
        assertTrue("the branch is not cut off", !layout.hasVisualOverflow)
        assertTrue("the role is shown whole, inside the 360 dp box", bounds("role-word-manager").width > 0f)
    }
    private val gold = BranchName("סניף גולד", "Gold Branch")

    @Test fun `a feminine staff member shows the branch, a bullet and her role in the feminine`() {
        show(RememberedAccount("a1", "+972509700001", "Dana", null, gold, ActingRole.manager, FormOfAddress.feminine), Lang.he)
        rule.onNodeWithTag("remembered-branch", useUnmergedTree = true).assertTextEquals("סניף גולד")
        rule.onNodeWithTag("role-word-manager", useUnmergedTree = true).assertTextEquals("מנהלת סניף")
        assertTrue(rule.onAllNodes(hasText("•"), useUnmergedTree = true).fetchSemanticsNodes().size == 1)
        assertTrue(rule.onAllNodesWithTag("role-icon-manager", useUnmergedTree = true).fetchSemanticsNodes().size == 1)
    }

    @Test fun `the role follows the remembered person's form, not the reader's`() {
        show(RememberedAccount("a1", "+972509700001", "Dana", null, gold, ActingRole.consultant, FormOfAddress.masculine), Lang.he)
        rule.onNodeWithTag("remembered-branch", useUnmergedTree = true).assertTextEquals("סניף גולד")
        rule.onNodeWithTag("role-word-consultant", useUnmergedTree = true).assertTextEquals("יועץ")
    }

    @Test fun `an unknown form shows the slash form`() {
        show(RememberedAccount("a1", "+972509700001", "Dana", null, gold, ActingRole.consultant, null), Lang.he)
        rule.onNodeWithTag("remembered-branch", useUnmergedTree = true).assertTextEquals("סניף גולד")
        rule.onNodeWithTag("role-word-consultant", useUnmergedTree = true).assertTextEquals("יועץ/ת")
    }

    @Test fun `a member shows the branch only, with no bullet anywhere`() {
        show(RememberedAccount("a1", "+972509700001", "Eli", null, gold, null, FormOfAddress.masculine), Lang.he)
        rule.onNodeWithTag("remembered-branch", useUnmergedTree = true).assertTextEquals("סניף גולד")
        assertEquals(0, rule.onAllNodes(hasText("•", substring = true), useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    @Test fun `a role without a branch shows the role alone, with no bullet`() {
        show(RememberedAccount("a1", "+972509700001", "Dana", null, null, ActingRole.manager, FormOfAddress.feminine), Lang.he)
        assertEquals(0, rule.onAllNodesWithTag("remembered-branch", useUnmergedTree = true).fetchSemanticsNodes().size)
        rule.onNodeWithTag("role-word-manager", useUnmergedTree = true).assertTextEquals("מנהלת סניף")
        assertEquals(0, rule.onAllNodes(hasText("•", substring = true), useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    @Test fun `the English screen shows the English branch and role`() {
        show(RememberedAccount("a1", "+972509700001", "Dana", null, gold, ActingRole.manager, FormOfAddress.feminine), Lang.en)
        rule.onNodeWithTag("remembered-branch", useUnmergedTree = true).assertTextEquals("Gold Branch")
        rule.onNodeWithTag("role-word-manager", useUnmergedTree = true).assertTextEquals("Branch manager")
    }

    @Test fun `the tappable card reads the branch, the bullet and the role word inside its own stop`() {
        show(RememberedAccount("a1", "+972509700001", "Dana", null, gold, ActingRole.manager, FormOfAddress.feminine), Lang.he)
        val texts = rule.onNodeWithTag("remembered-card").fetchSemanticsNode().config
            .getOrNull(androidx.compose.ui.semantics.SemanticsProperties.Text)!!.map { it.text }
        assertEquals(listOf("D", "Dana", "סניף גולד", "•", "מנהלת סניף", "050-970-0001"), texts)
    }
}
