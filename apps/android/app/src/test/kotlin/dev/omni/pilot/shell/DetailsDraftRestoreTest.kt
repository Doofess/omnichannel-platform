package dev.omni.pilot.shell

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.LayoutDirection
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import dev.omni.pilot.api.model.Admission
import dev.omni.pilot.api.model.Language
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.api.model.MeBranch
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.onboarding.DetailsFormModel
import dev.omni.pilot.onboarding.DetailsFormScreen
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.editableText
import dev.omni.pilot.testing.testDeskTickets
import dev.omni.pilot.testing.testInstallationId
import dev.omni.pilot.ui.theme.OmniTheme
import dev.omni.pilot.ui.theme.ThemePreference
import java.io.File
import java.util.UUID
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Pins the wiring in [rememberDetailsModel]: the typed text survives a process restart, and only for the account and details it was typed against. */
@RunWith(RobolectricTestRunner::class)
class DetailsDraftRestoreTest {
    @get:Rule val rule = createComposeRule()
    private val env = TestEnv(SessionStatus.Authenticated("u1"))
    private val file = File(System.getProperty("java.io.tmpdir"), "draft-${UUID.randomUUID()}.preferences_pb")

    @After fun tearDown() {
        env.close()
        file.delete()
    }

    private val services = AppServices(
        api = env.fake.api, auth = env.auth, gate = env.gate,
        prefs = Prefs(PreferenceDataStoreFactory.create(scope = env.scope) { file }),
        pilotBranchId = env.branchId, installationId = testInstallationId, deskTickets = testDeskTickets(), scope = env.scope, clock = { 0L },
    )

    private fun me(accountId: String = "a1", version: Int = 3) = Me(
        account_id = accountId, account_version = version, language = Language.he, profile_completion_required = true,
        verified_phone_e164 = "+972501234567",
        branches = listOf(MeBranch(branch_id = "b1", admission = Admission("admitted"), member_id = "m1", staff_roles = emptyList())),
        capabilities = emptyList(), passkey_enrollment_available = false, pin_set = false, details = null,
    )

    private var who = me()
    private var model: DetailsFormModel? = null

    private fun StateRestorationTester.show() = setContent {
        OmniTheme(ThemePreference.light, LayoutDirection.Rtl) {
            CompositionLocalProvider(LocalStrings provides StringContext(Lang.he, Form.slash)) {
                val m = rememberDetailsModel(who, services, "Details")
                model = m
                DetailsFormScreen(m, onSignOut = {})
            }
        }
    }

    private fun typeAndRestore(after: Me): StateRestorationTester {
        val tester = StateRestorationTester(rule)
        tester.show()
        rule.onNodeWithTag("details-name-first-he").performScrollTo().performTextInput("דנה")
        rule.onNodeWithTag("details-name-last-he").performScrollTo().performTextInput("כהן")
        rule.waitForIdle()
        // The process died: every retained model is gone, and the screen is composed again over whoever is signed in now.
        services.release(services.retainedKeys())
        who = after
        tester.emulateSavedInstanceStateRestore()
        rule.waitForIdle()
        return tester
    }

    @Test fun `typed text survives a restore that drops the retained models`() {
        typeAndRestore(me())
        rule.onNodeWithTag("details-name-first-he").performScrollTo()
        assertEquals("דנה", rule.onNodeWithTag("details-name-first-he").editableText())
        assertEquals("כהן", rule.onNodeWithTag("details-name-last-he").editableText())
        assertEquals("דנה", model!!.draft().firstHe)
        assertEquals("כהן", model!!.draft().lastHe)
    }

    @Test fun `a draft typed for another account is ignored after the restore`() {
        typeAndRestore(me(accountId = "a2"))
        assertEquals("", rule.onNodeWithTag("details-name-first-he").performScrollTo().editableText())
    }

    @Test fun `a draft typed against other details is ignored after the restore`() {
        typeAndRestore(me(version = 4))
        assertEquals("", rule.onNodeWithTag("details-name-first-he").performScrollTo().editableText())
    }
}
