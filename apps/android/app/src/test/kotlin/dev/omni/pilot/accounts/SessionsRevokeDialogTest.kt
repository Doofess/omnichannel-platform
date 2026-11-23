package dev.omni.pilot.accounts

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.Feedback
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class SessionsRevokeDialogTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private var done = 0
    private var dismissed = 0

    @Before fun clean() = Feedback.clear()

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun shown(text: String) = rule.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    private fun show(subject: AccountSubject = AccountsFixtures.member) {
        val model = SessionsRevokeModel(fake.api, AccountsFixtures.acting(fake), subject, onDone = {})
        rule.setOmni { SessionsRevokeDialog(model, work = rememberCoroutineScope(), onDone = { done++ }, onDismiss = { dismissed++ }) }
        rule.waitUntil(5_000) { exists("revoke-dialog") }
    }

    @Test fun `the dialog names the person and asks for a reason`() {
        show()
        assertTrue(shown(hebrew(K.SESSIONS_REVOKE_CONFIRM, "name" to "Dana Levi")))
        assertTrue(exists("revoke-reason"))
        assertTrue(exists("revoke-confirm"))
    }

    @Test fun `a blank reason shows the required message and sends nothing`() {
        show()
        rule.onNodeWithTag("revoke-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { shown(hebrew(K.COMMON_REASON_REQUIRED)) }
        assertTrue(fake.requestsTo("POST", AccountsFixtures.MEMBER_REVOKE).isEmpty())
        assertEquals(0, done)
    }

    @Test fun `a refusal stays in the dialog with its message`() {
        fake.on("POST", AccountsFixtures.MEMBER_REVOKE, Answer.problem(403, "STAFF_GRANT_REQUIRED"))
        show()
        rule.onNodeWithTag("revoke-reason").performTextInput("Lost phone")
        rule.onNodeWithTag("revoke-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("revoke-error") }
        assertTrue(exists("revoke-dialog"))
        assertEquals(0, done)
    }

    @Test fun `success closes the dialog`() {
        fake.on("POST", AccountsFixtures.MEMBER_REVOKE, Answer.ok(AccountsFixtures.REVOKED))
        show()
        rule.onNodeWithTag("revoke-reason").performTextInput("Lost phone")
        rule.onNodeWithTag("revoke-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { done == 1 }
        assertEquals(K.SESSIONS_REVOKED, Feedback.message.value)
    }

    @Test fun `the reason is starred`() {
        show()
        rule.onNodeWithTag("revoke-reason", useUnmergedTree = true).assertStarred()
    }
}
