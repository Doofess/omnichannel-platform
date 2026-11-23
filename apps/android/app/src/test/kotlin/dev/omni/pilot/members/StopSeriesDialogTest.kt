package dev.omni.pilot.members

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.StandingSeries
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog
import dev.omni.pilot.testing.Answer as FakeAnswer

/** The stop window on its own (the member page tests only open it): hint, reason rule, summary, done and Back. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class StopSeriesDialogTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val stopPath = "${StandingFixtures.SERIES}/sr1/stop"
    private var dismissed = 0
    private var done = 0

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun show(role: ActingRole) {
        val current: StandingSeries = StandingFixtures.series()
        val model = StopSeriesModel(
            fake.api, ActingContext(fake.api, "b1", role, MemberFixtures.meFor(role)), appScope(), "p-s1", { current }, { true },
        )
        rule.setOmni { StopSeriesDialog(model, onDone = { done++ }, onDismiss = { dismissed++ }) }
        rule.waitUntil(5_000) { exists("stop-dialog") }
    }

    @Suppress("DEPRECATION")
    private fun back() = rule.runOnUiThread { ShadowDialog.getLatestDialog().onBackPressed() }

    @Test fun `only a manager is told a reason is needed`() {
        show(ActingRole.manager)
        assertTrue(exists("stop-manager-hint"))
    }

    @Test fun `a trainer sees no manager hint`() {
        show(ActingRole.trainer)
        assertFalse(exists("stop-manager-hint"))
        assertTrue(exists("stop-booked-keep"))
        assertTrue(exists("stop-booked-cancel"))
    }

    @Test fun `a manager who cancels the booked sessions without a reason is told so and nothing is sent`() {
        show(ActingRole.manager)
        rule.onNodeWithTag("stop-booked-cancel").performClick()
        rule.onNodeWithTag("stop-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { rule.onAllNodes(hasText(hebrew(K.COMMON_REASON_REQUIRED))).fetchSemanticsNodes().isNotEmpty() }
        assertTrue(fake.requestsTo("POST", stopPath).isEmpty())
        assertFalse(exists("stop-summary"))
    }

    @Test fun `a confirmed stop shows how many sessions were cancelled and done closes the window`() {
        fake.on("POST", stopPath, StandingFixtures.written(StandingFixtures.seriesJson(state = "stopped"), cancelled = listOf("a1", "a2")))
        show(ActingRole.manager)
        rule.onNodeWithTag("stop-booked-cancel").performClick()
        rule.onNodeWithTag("stop-reason").performTextInput("Moved away")
        rule.onNodeWithTag("stop-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("stop-summary") }
        assertEquals(1, fake.requestsTo("POST", stopPath).size)
        assertTrue(rule.onAllNodes(hasText(hebrew(K.STANDING_SUMMARY_CANCELLED, "n" to 2))).fetchSemanticsNodes().isNotEmpty())
        assertFalse(exists("stop-confirm"))
        assertEquals(0, done)
        rule.onNodeWithTag("stop-done").performClick()
        assertEquals(1, done)
    }

    @Test fun `system back closes the window and sends nothing`() {
        show(ActingRole.trainer)
        back()
        rule.waitUntil(5_000) { dismissed == 1 }
        assertTrue(fake.requestsTo("POST", stopPath).isEmpty())
    }

    @Test fun `system back is ignored while the stop is out, and a refused stop shows its error`() {
        fake.on("POST", stopPath, FakeAnswer.problem(409, "SERIES_NOT_ACTIVE"))
        val hold = fake.hold("POST", stopPath)
        show(ActingRole.trainer)
        rule.onNodeWithTag("stop-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { hold.isReached }
        rule.waitForIdle()
        back()
        rule.waitForIdle()
        assertEquals(0, dismissed)
        hold.release()
        rule.waitUntil(5_000) { exists("stop-error") }
        assertTrue(exists("stop-dialog"))
    }

    @Test fun `a manager's reason is starred, a trainer's only when cancelling the booked sessions`() {
        show(ActingRole.manager)
        rule.onNodeWithTag("stop-reason", useUnmergedTree = true).assertStarred()
    }

    @Test fun `a trainer keeping the booked sessions has no star on the reason, cancelling them has`() {
        show(ActingRole.trainer)
        rule.onNodeWithTag("stop-reason", useUnmergedTree = true).assertNotStarred()
        rule.onNodeWithTag("stop-booked-cancel").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("stop-reason", useUnmergedTree = true).assertStarred()
    }
}
