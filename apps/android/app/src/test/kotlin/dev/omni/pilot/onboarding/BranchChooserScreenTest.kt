package dev.omni.pilot.onboarding

import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performClick
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.gate.BranchOption
import dev.omni.pilot.gate.BranchOptionState
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.testing.english
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class BranchChooserScreenTest {
    @get:Rule val rule = createComposeRule()

    private val options = listOf(
        BranchOption("b1", "סניף א", "Branch A", listOf(ActingRole.manager, ActingRole.member), BranchOptionState.Usable),
        BranchOption("b2", "סניף ב", "Branch B", listOf(ActingRole.trainer), BranchOptionState.SignedOut),
        BranchOption("b3", "סניף ג", null, listOf(ActingRole.receptionist), BranchOptionState.AccessOff),
    )
    private val chosen = mutableListOf<String>()
    private val sent = mutableListOf<String>()
    private var retries = 0
    private var signedOut = 0

    private val loadingNow = androidx.compose.runtime.mutableStateOf(false)
    private val failedNow = androidx.compose.runtime.mutableStateOf(false)

    private fun show(
        loading: Boolean = false,
        failed: Boolean = false,
        signOut: Boolean = false,
        lang: Lang = Lang.he,
        rows: List<BranchOption> = options,
        notice: String? = null,
    ) {
        loadingNow.value = loading
        failedNow.value = failed
        rule.setOmni(lang) {
            BranchChooserScreen(
                options = rows, loading = loadingNow.value, failed = failedNow.value,
                onChoose = { chosen += it }, onSendCode = { sent += it }, onRetry = { retries++ },
                onSignOut = if (signOut) ({ signedOut++ }) else null,
                notice = notice,
            )
        }
    }

    private fun exists(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()

    @Test fun `rows show their texts, access-off rows do not click`() {
        show()
        rule.onNodeWithText(hebrew(K.BRANCH_CHOOSE_TITLE)).assertIsDisplayed()
        // A usable row: the name and the roles, joined with a bullet.
        rule.onNodeWithText("סניף א").assertIsDisplayed()
        // Each role is its word (the manager with its icon, the member without), the bullet between them.
        rule.onNodeWithText(hebrew(K.ACCOUNT_ROLE_MANAGER)).assertIsDisplayed()
        rule.onNodeWithText(hebrew(K.ACCOUNT_ROLE_MEMBER)).assertIsDisplayed()
        assertTrue(rule.onAllNodesWithTag("role-icon-manager", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
        assertTrue(rule.onAllNodesWithTag("role-icon-member", useUnmergedTree = true).fetchSemanticsNodes().isEmpty())
        rule.onNodeWithTag("chooser-row-b1").performClick()
        assertEquals(listOf("b1"), chosen)
        // A signed-out row: the BRANCH_SIGNED_OUT text and the Send code button; the row itself is not a tap target.
        rule.onNodeWithText("סניף ב").assertIsDisplayed()
        rule.onNodeWithText(Strings.errorMessage("BRANCH_SIGNED_OUT", StringContext(Lang.he, Form.slash))!!).assertIsDisplayed()
        rule.onNodeWithTag("chooser-send-b2").assertIsDisplayed()
        rule.onNodeWithText(hebrew(K.PHONE_SEND)).assertIsDisplayed()
        rule.onNodeWithTag("chooser-row-b2").assertHasNoClickAction()
        // An access-off row: greyed text, no click, no button.
        rule.onNodeWithText("סניף ג").assertIsDisplayed()
        rule.onNodeWithText(hebrew(K.AUTH_SESSION_ENDED_ACCESS_OFF)).assertIsDisplayed()
        rule.onNodeWithTag("chooser-row-b3").assertHasNoClickAction()
        rule.onNodeWithTag("chooser-row-b3").performClick()
        assertTrue(!exists("chooser-send-b3"))
        assertEquals(listOf("b1"), chosen)
    }

    @Test fun `a branch name follows the language and falls back to the other one`() {
        show(lang = Lang.en)
        rule.onNodeWithText("Branch A").assertIsDisplayed()
        rule.onNodeWithText("Branch B").assertIsDisplayed()
        // b3 has no English name: the Hebrew one shows.
        rule.onNodeWithText("סניף ג").assertIsDisplayed()
        rule.onNodeWithText(english(K.BRANCH_CHOOSE_TITLE)).assertIsDisplayed()
    }

    @Test fun `Send code calls back with the branch`() {
        show()
        rule.onNodeWithTag("chooser-send-b2").performClick()
        assertEquals(listOf("b2"), sent)
        assertEquals(emptyList<String>(), chosen)
    }

    @Test fun `loading, failure and Try again`() {
        show(loading = true)
        rule.onNodeWithText(hebrew(K.COMMON_LOADING)).assertIsDisplayed()
        assertTrue(!exists("chooser-retry"))
        loadingNow.value = false
        failedNow.value = true
        rule.waitForIdle()
        rule.onNodeWithText(hebrew(K.AUTH_LOAD_FAILED)).assertIsDisplayed()
        assertTrue(!exists("chooser-loading"))
        rule.onNodeWithTag("chooser-retry").performClick()
        assertEquals(1, retries)
    }

    @Test fun `Sign out only when offered`() {
        show()
        assertTrue(!exists("chooser-sign-out"))
    }

    @Test fun `Sign out calls back when offered`() {
        show(signOut = true)
        rule.onNodeWithTag("chooser-sign-out").performScrollTo().performClick()
        assertEquals(1, signedOut)
    }

    @Test fun `a notice shows above the rows`() {
        show(notice = "Code failed")
        rule.onNodeWithTag("chooser-notice").assertIsDisplayed()
        rule.onNodeWithText("Code failed").assertIsDisplayed()
        val noticeTop = rule.onNodeWithTag("chooser-notice").getUnclippedBoundsInRoot().top
        val rowTop = rule.onNodeWithTag("chooser-row-b1").getUnclippedBoundsInRoot().top
        assertTrue(noticeTop < rowTop)
    }

    @Test fun `no notice by default`() {
        show()
        assertTrue(!exists("chooser-notice"))
    }

    @Test fun `a usable row reads the branch name, then each role, as one stop, and not the bullet, which is still shown`() {
        show()
        val texts = rule.onNodeWithTag("chooser-row-b1").fetchSemanticsNode().config
            .getOrNull(androidx.compose.ui.semantics.SemanticsProperties.Text)!!.map { it.text }
        assertEquals(listOf("סניף א", hebrew(K.ACCOUNT_ROLE_MANAGER), hebrew(K.ACCOUNT_ROLE_MEMBER)), texts)
        // The bullet is drawn (the chooser's own separator) though it is not read.
        val bullet = rule.onNodeWithTag("role-separator-manager", useUnmergedTree = true).fetchSemanticsNode()
        assertTrue(bullet.boundsInRoot.width > 0f)
    }
}
