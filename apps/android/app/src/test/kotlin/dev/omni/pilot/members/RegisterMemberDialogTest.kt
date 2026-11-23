package dev.omni.pilot.members

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.editableText
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.shadows.ShadowDialog

/** The birth date picker opened on top of the register window: Back and Cancel close the picker and nothing else. */
@RunWith(RobolectricTestRunner::class)
class RegisterMemberDialogTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private var dismissed = false

    private fun exists(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()

    private fun openPicker() {
        val model = RegisterMemberModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(), true, { "reason" },
        )
        rule.setOmni { RegisterMemberDialog(model, onDismiss = { dismissed = true }) }
        rule.onNodeWithTag("register-phone").performTextInput("0501234567")
        rule.waitForIdle()
        rule.onNodeWithTag("birth-date-pick").performScrollTo().performClick()
        rule.waitForIdle()
        assertTrue(exists("birth-picker"))
    }

    @Test fun `system Back closes only the picker, and the register form keeps what was typed`() {
        openPicker()
        @Suppress("DEPRECATION")
        rule.runOnUiThread { ShadowDialog.getLatestDialog().onBackPressed() }
        rule.waitForIdle()
        assertFalse(exists("birth-picker"))
        assertTrue(exists("register-dialog"))
        assertFalse(dismissed)
        assertEquals("0501234567", rule.onNodeWithTag("register-phone").editableText())
    }

    @Test fun `Cancel closes only the picker`() {
        openPicker()
        rule.onNodeWithTag("birth-picker-cancel").performClick()
        rule.waitForIdle()
        assertFalse(exists("birth-picker"))
        assertTrue(exists("register-dialog"))
        assertFalse(dismissed)
        assertEquals("0501234567", rule.onNodeWithTag("register-phone").editableText())
    }

    @Test fun `the register window stars the phone and the client number, and not the email`() {
        val model = RegisterMemberModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(), true, { "reason" },
        )
        rule.setOmni { RegisterMemberDialog(model, onDismiss = {}) }
        rule.onNodeWithTag("register-phone", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("register-client", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("register-email", useUnmergedTree = true).assertNotStarred()
        rule.onNodeWithTag("register-name-he", useUnmergedTree = true).assertNotStarred()
        rule.onNodeWithTag("register-birth-date", useUnmergedTree = true).assertNotStarred()
    }
}
