package dev.omni.pilot.accounts

import dev.omni.pilot.testing.editableText
import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.Strings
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
class RecoveryDialogTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private var done = 0

    @Before fun clean() = Feedback.clear()

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun shown(text: String) = rule.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()
    private fun type(tag: String, text: String) = rule.onNodeWithTag(tag).performScrollTo().performTextInput(text)
    private fun replacePhone(tag: String, text: String) = rule.onNodeWithTag(tag).performScrollTo().performTextReplacement(text)
    private fun tap(tag: String) = rule.onNodeWithTag(tag).performScrollTo().performClick()

    private fun show(subject: AccountSubject = AccountsFixtures.member) {
        val model = RecoveryModel(fake.api, AccountsFixtures.acting(fake), subject, onDone = {})
        rule.setOmni { RecoveryDialog(model, work = rememberCoroutineScope(), onDone = { done++ }, onDismiss = {}) }
        rule.waitUntil(5_000) { exists("recovery-dialog") }
    }

    @Test fun `the dialog shows the title with the name, the warning and an empty phone field`() {
        show()
        assertTrue(shown(hebrew(K.RECOVERY_TITLE, "name" to "Dana Levi")))
        assertTrue(shown(hebrew(K.RECOVERY_BODY)))
        assertTrue(shown(hebrew(K.RECOVERY_ID_CHECKED)))
        assertEquals("", rule.onNodeWithTag("recovery-phone").editableText())
    }

    @Test fun `confirm needs the id check and a reason`() {
        show()
        rule.onNodeWithTag("recovery-confirm").performScrollTo().assertIsNotEnabled()
        type("recovery-reason", "New SIM")
        rule.onNodeWithTag("recovery-confirm").assertIsNotEnabled()
        rule.onNodeWithTag("recovery-id-checked").performScrollTo().assertIsOff()
        tap("recovery-id-checked")
        rule.onNodeWithTag("recovery-id-checked").assertIsOn()
        rule.onNodeWithTag("recovery-confirm").assertIsEnabled()
        tap("recovery-id-checked")
        rule.onNodeWithTag("recovery-confirm").assertIsNotEnabled()
    }

    @Test fun `an invalid number shows the phone message and sends nothing`() {
        show()
        replacePhone("recovery-phone", "12")
        tap("recovery-id-checked")
        type("recovery-reason", "New SIM")
        tap("recovery-confirm")
        val message = Strings.errorMessage("PHONE_INVALID", StringContext(Lang.he, Form.slash))!!
        rule.waitUntil(5_000) { shown(message) }
        assertTrue(fake.requestsTo("POST", AccountsFixtures.RECOVERIES).isEmpty())
    }

    @Test fun `a number held by another account stays in the dialog`() {
        fake.on("POST", AccountsFixtures.RECOVERIES, Answer.problem(409, "PHONE_ALREADY_BOUND"))
        show()
        replacePhone("recovery-phone", "0509700002")
        tap("recovery-id-checked")
        type("recovery-reason", "New SIM")
        tap("recovery-confirm")
        rule.waitUntil(5_000) { exists("recovery-error") }
        assertTrue(exists("recovery-dialog"))
        assertEquals(0, done)
    }

    @Test fun `success closes the dialog`() {
        fake.on("POST", AccountsFixtures.RECOVERIES, Answer.ok(AccountsFixtures.STARTED))
        show(AccountsFixtures.staff)
        replacePhone("recovery-phone", "0509700002")
        tap("recovery-id-checked")
        type("recovery-reason", "New SIM")
        tap("recovery-confirm")
        rule.waitUntil(5_000) { done == 1 }
        assertEquals(K.RECOVERY_DONE, Feedback.message.value)
    }

    @Test fun `the new phone and the reason are starred, the ID checked tick is not`() {
        show()
        rule.onNodeWithTag("recovery-phone", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("recovery-reason", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("recovery-id-checked", useUnmergedTree = true).assertNotStarred()
    }
}
