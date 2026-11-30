package dev.omni.pilot.members

import org.robolectric.annotation.Config
import dev.omni.pilot.testing.Answer
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.semantics.SemanticsActions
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
import dev.omni.pilot.ui.NamePart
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
        assertEquals("050-123-4567", rule.onNodeWithTag("register-phone").editableText())
    }

    @Test fun `Cancel closes only the picker`() {
        openPicker()
        rule.onNodeWithTag("birth-picker-cancel").performClick()
        rule.waitForIdle()
        assertFalse(exists("birth-picker"))
        assertTrue(exists("register-dialog"))
        assertFalse(dismissed)
        assertEquals("050-123-4567", rule.onNodeWithTag("register-phone").editableText())
    }

    @Test fun `the register window stars the phone and the client number, and not the email`() {
        val model = RegisterMemberModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(), true, { "reason" },
        )
        rule.setOmni { RegisterMemberDialog(model, onDismiss = {}) }
        rule.onNodeWithTag("register-phone", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("register-client", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("register-email", useUnmergedTree = true).assertNotStarred()
        rule.onNodeWithTag("register-name-first-he", useUnmergedTree = true).assertNotStarred()
        rule.onNodeWithTag("register-birth-date", useUnmergedTree = true).assertNotStarred()
    }

    private fun registerModel() = RegisterMemberModel(
        fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(), true, { "reason" },
    )

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `the form's buttons are the window's actions and show without scrolling`() {
        val model = registerModel()
        rule.setOmni { RegisterMemberDialog(model, onDismiss = {}) }
        rule.onNodeWithTag("register-continue").assertIsDisplayed()
        rule.onNodeWithTag("register-cancel").assertIsDisplayed()
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `the confirmation's buttons show without scrolling`() {
        val model = registerModel()
        model.setName(NamePart.FirstEn, "Dana")
        model.setName(NamePart.LastEn, "Levi")
        model.setPhone("0521234567")
        model.setClientNumber("12345")
        model.next()
        rule.setOmni { RegisterMemberDialog(model, onDismiss = {}) }
        rule.waitUntil(5_000) { exists("register-confirm") }
        rule.onNodeWithTag("register-confirm").assertIsDisplayed()
        rule.onNodeWithTag("register-back").assertIsDisplayed()
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `the failed activation's buttons show without scrolling`() {
        val row = MemberFixtures.member().replace(""""active":true""", """"active":false""")
        fake.on("POST", "/branches/b1/members", Answer.ok(row.dropLast(1) + ""","restored":false}"""))
        fake.on("POST", "/branches/b1/members/m1/activity", Answer.problem(403, "FORBIDDEN"))
        val model = registerModel()
        model.setActivateNow(true)
        model.setName(NamePart.FirstEn, "Dana")
        model.setName(NamePart.LastEn, "Levi")
        model.setPhone("0521234567")
        model.setClientNumber("12345")
        model.next()
        rule.setOmni { RegisterMemberDialog(model, onDismiss = {}) }
        rule.waitUntil(5_000) { exists("register-confirm") }
        rule.onNodeWithTag("register-confirm").performClick()
        rule.waitUntil(5_000) { exists("register-retry") }
        rule.onNodeWithTag("register-retry").assertIsDisplayed()
        rule.onNodeWithTag("register-open-member").assertIsDisplayed()
        rule.onNodeWithTag("register-cancel").assertIsDisplayed()
    }

    // --- Issue #213: Continue (or a refused registration) brings the first field in error into view ---

    private fun valid(): RegisterMemberModel = registerModel().also {
        it.setPhone("0521234567")
        it.setClientNumber("12345")
    }

    private fun show(model: RegisterMemberModel) = rule.setOmni { RegisterMemberDialog(model, onDismiss = {}) }

    private fun scrollToBottom() {
        rule.onNodeWithTag("register-activate").performScrollTo()
    }

    /** Scrolls to the bottom (the field must be out of sight unless it sits there), presses Continue and expects the field shown, and focused when an input. */
    private fun assertRevealed(tag: String, focused: Boolean = true, hiddenAtBottom: Boolean = true) {
        scrollToBottom()
        if (hiddenAtBottom) rule.onNodeWithTag(tag).assertIsNotDisplayed()
        rule.onNodeWithTag("register-continue").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag(tag).assertIsDisplayed()
        if (focused) rule.onNodeWithTag(tag).assertIsFocused()
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `a name part in error from the end of the form is scrolled up to and focused`() {
        val model = valid()
        model.setName(NamePart.LastHe, "לוי")
        show(model)
        assertRevealed("register-name-first-he")
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `an English name part in error is scrolled to and focused`() {
        val model = valid()
        model.setName(NamePart.FirstEn, "Dana")
        show(model)
        assertRevealed("register-name-last-en")
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `a bad phone from the end of the form is scrolled up to and focused`() {
        val model = valid()
        model.setPhone("12345")
        show(model)
        assertRevealed("register-phone")
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `a bad client number from the end of the form is scrolled up to and focused`() {
        val model = valid()
        model.setClientNumber("123")
        show(model)
        assertRevealed("register-client")
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `a bad birth date from the end of the form is shown and focused`() {
        val model = valid()
        model.setBirthDate("31/02/2000")
        show(model)
        assertRevealed("register-birth-date", hiddenAtBottom = false)
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `a bad email is shown and focused`() {
        val model = valid()
        model.setEmail("not-an-email")
        show(model)
        assertRevealed("register-email", hiddenAtBottom = false)
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `with a name part and the email both wrong the first on screen wins`() {
        val model = valid()
        model.setName(NamePart.FirstEn, "Dana")
        model.setEmail("not-an-email")
        show(model)
        scrollToBottom()
        rule.onNodeWithTag("register-continue").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("register-name-last-en").assertIsDisplayed().assertIsFocused()
        rule.onNodeWithTag("register-email").assertIsNotFocused()
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `a second Continue with the same error reveals the field again`() {
        val model = valid()
        model.setName(NamePart.LastHe, "לוי")
        show(model)
        assertRevealed("register-name-first-he")
        scrollToBottom()
        rule.onNodeWithTag("register-name-first-he").assertIsNotDisplayed()
        rule.onNodeWithTag("register-continue").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("register-name-first-he").assertIsDisplayed().assertIsFocused()
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `a refusal with CLIENT_NUMBER_TAKEN after Confirm returns to the form with the client number in view and focused`() {
        fake.on("POST", "/branches/b1/members", Answer.problem(409, "CLIENT_NUMBER_TAKEN"))
        val model = valid()
        model.next()
        show(model)
        rule.waitUntil(5_000) { exists("register-confirm") }
        rule.onNodeWithTag("register-confirm").performClick()
        rule.waitUntil(5_000) { exists("register-client") }
        rule.waitForIdle()
        rule.onNodeWithTag("register-client").assertIsDisplayed().assertIsFocused()
    }

    /**
     * A window so short (a landscape phone, large text) that the confirmation itself scrolls. It is scrolled to its bottom before
     * Confirm, so the form that a refusal returns to keeps that offset and has the banner above the visible part: only the window's
     * reveal can show it. (On a roomier window the short confirmation resets the scroll to the top and the banner is shown anyway.)
     */
    @Config(sdk = [35], qualifiers = "w640dp-h200dp", fontScale = 2.0f)
    @Test fun `a banner-only refusal brings the banner into view and focuses no field`() {
        fake.on("POST", "/branches/b1/members", Answer.problem(409, "PHONE_IS_STAFF"))
        val model = valid()
        model.setName(NamePart.FirstHe, "דניאלה-אסתר")
        model.setName(NamePart.LastHe, "בן-שושן לוינשטיין")
        model.setName(NamePart.FirstEn, "Danielle-Esther")
        model.setName(NamePart.LastEn, "Ben-Shoshan Levinstein")
        model.next()
        show(model)
        rule.waitUntil(5_000) { exists("register-confirm") }
        rule.onNode(hasScrollAction()).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1000f) }
        rule.waitForIdle()
        rule.onNodeWithTag("register-confirm").performClick()
        rule.waitUntil(5_000) { exists("register-error") }
        rule.waitForIdle()
        rule.onNodeWithTag("register-error").assertIsDisplayed()
        rule.onNodeWithTag("register-phone").assertIsNotFocused()
        rule.onNodeWithTag("register-client").assertIsNotFocused()
    }

    /**
     * The registration is saved and the activation refused: the window swaps the confirmation for the failed-activation view, whose
     * first banner fills the scrolling body of this short window at large text (the three stacked buttons take the rest), so the
     * error banner under it starts below the fold unless the window reveals it. The confirmation is not scrolled first: a scroll
     * kept from it would be clamped to the bottom of the shorter view and show the banner anyway.
     */
    @Config(sdk = [35], qualifiers = "w360dp-h360dp", fontScale = 2.0f)
    @Test fun `a refused activation after the registration brings the error banner into view`() {
        val row = MemberFixtures.member().replace(""""active":true""", """"active":false""")
        fake.on("POST", "/branches/b1/members", Answer.ok(row.dropLast(1) + ""","restored":false}"""))
        fake.on("POST", "/branches/b1/members/m1/activity", Answer.problem(403, "FORBIDDEN"))
        val model = valid()
        model.setActivateNow(true)
        model.next()
        show(model)
        rule.waitUntil(5_000) { exists("register-confirm") }
        rule.onNodeWithTag("register-confirm").performClick()
        rule.waitUntil(5_000) { exists("register-error") }
        rule.waitForIdle()
        rule.onNodeWithTag("register-error").assertIsDisplayed()
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `a refusal with PHONE_ALREADY_REGISTERED brings Open existing into view and focuses it`() {
        fake.on("POST", "/branches/b1/members", Answer.problem(409, "PHONE_ALREADY_REGISTERED"))
        val model = valid()
        model.next()
        show(model)
        rule.waitUntil(5_000) { exists("register-confirm") }
        rule.onNodeWithTag("register-confirm").performClick()
        rule.waitUntil(5_000) { exists("register-open-existing") }
        rule.waitForIdle()
        rule.onNodeWithTag("register-open-existing").assertIsDisplayed().assertIsFocused()
        rule.onNodeWithTag("register-phone").assertIsNotFocused()
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `opening the window, typing and Back from the confirmation reveal nothing`() {
        val model = valid()
        model.setPhone("12345")
        model.next()
        assertEquals(1, model.state.value.focusTick)
        show(model)
        rule.waitForIdle()
        rule.onNodeWithTag("register-phone").assertIsNotFocused()
        rule.onNodeWithTag("register-phone").performTextInput("0")
        rule.waitForIdle()
        rule.onNodeWithTag("register-name-first-he").assertIsNotFocused()
        model.setPhone("0521234567")
        model.next()
        rule.waitUntil(5_000) { exists("register-back") }
        rule.onNodeWithTag("register-back").performClick()
        rule.waitUntil(5_000) { exists("register-phone") }
        rule.waitForIdle()
        rule.onNodeWithTag("register-phone").assertIsNotFocused()
        rule.onNodeWithTag("register-client").assertIsNotFocused()
        assertEquals(1, model.state.value.focusTick)
    }
}
