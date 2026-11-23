package dev.omni.pilot.appointments.detail

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.detail.DetailFixtures.PATH
import dev.omni.pilot.appointments.detail.DetailFixtures.appt
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.setOmni
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class DurationDialogTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val path = "$PATH/duration"

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    // 07:00Z on 27 October 2026 is 09:00 in Jerusalem (UTC+2), so 60 minutes end at 10:00 and 75 at 10:15.
    private fun model(): DurationModel {
        val shown = OmniJson.json.decodeFromString(
            Appointment.serializer(), appt(version = 3, actions = """["duration"]""", startsAt = "2026-10-27T07:00:00Z", endsAt = "2026-10-27T08:00:00Z"),
        )
        return DurationModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.me), CoroutineScope(Dispatchers.Unconfined),
            appt = { shown }, onConflict = { true },
        )
    }

    @Test fun `steps change the value and the end time and stop at the limits`() {
        val m = model()
        rule.setOmni { DurationDialog(m, onDismiss = {}) }
        rule.onNodeWithTag("duration-value").assertTextContains("60", substring = true)
        rule.onNodeWithTag("duration-end").assertTextContains("10:00", substring = true)
        rule.onNodeWithTag("duration-more").performClick()
        rule.onNodeWithTag("duration-value").assertTextContains("75", substring = true)
        rule.onNodeWithTag("duration-end").assertTextContains("10:15", substring = true)
        repeat(20) { rule.onNodeWithTag("duration-more").takeIf { m.state.value.minutes < 240 }?.performClick() }
        rule.onNodeWithTag("duration-more").assertIsNotEnabled()
        repeat(20) { rule.onNodeWithTag("duration-less").takeIf { m.state.value.minutes > 15 }?.performClick() }
        rule.onNodeWithTag("duration-less").assertIsNotEnabled()
        rule.onNodeWithTag("duration-more").assertIsEnabled()
    }

    @Test fun `confirm needs a changed length and a blank reason shows the red line`() {
        fake.on("PATCH", path, Answer.ok(appt(version = 4)))
        val m = model()
        rule.setOmni { DurationDialog(m, onDismiss = {}) }
        rule.onNodeWithTag("duration-confirm").assertIsNotEnabled()
        rule.onNodeWithTag("duration-more").performClick()
        rule.onNodeWithTag("duration-confirm").assertIsEnabled()
        rule.onNodeWithTag("duration-confirm").performClick()
        rule.waitForIdle()
        assertTrue(exists("duration-reason-error"))
        assertTrue(fake.requestsTo("PATCH", path).isEmpty())
        rule.onNodeWithTag("duration-reason").performTextInput("longer")
        rule.waitForIdle()
        assertFalse(exists("duration-reason-error"))
        rule.onNodeWithTag("duration-confirm").performClick()
        rule.waitUntil(5_000) { m.state.value.done }
        assertEquals(1, fake.requestsTo("PATCH", path).size)
    }

    @Test fun `an overlap answer opens the overlap window and its button resends`() {
        fake.on(
            "PATCH", path,
            Answer.problem(
                409, "MEMBER_OVERLAP_CONFIRMATION_REQUIRED",
                """"overlap_confirmation":"tok-1","conflicts":[{"appointment_id":"x1","starts_at":"2026-10-27T07:00:00Z","ends_at":"2026-10-27T08:00:00Z"}]""",
            ),
            Answer.ok(appt(version = 4)),
        )
        val m = model()
        rule.setOmni { DurationDialog(m, onDismiss = {}) }
        rule.onNodeWithTag("duration-more").performClick()
        rule.onNodeWithTag("duration-reason").performTextInput("longer")
        rule.onNodeWithTag("duration-confirm").performClick()
        rule.waitUntil(5_000) { exists("duration-overlap-dialog") }
        rule.onNodeWithTag("duration-overlap-confirm").performClick()
        rule.waitUntil(5_000) { m.state.value.done }
        assertTrue(fake.requestsTo("PATCH", path)[1].body.contains("tok-1"))
    }

    @Test fun `an error shows on the window`() {
        fake.on("PATCH", path, Answer.problem(409, "SLOT_UNAVAILABLE"))
        val m = model()
        rule.setOmni { DurationDialog(m, onDismiss = {}) }
        rule.onNodeWithTag("duration-more").performClick()
        rule.onNodeWithTag("duration-reason").performTextInput("longer")
        rule.onNodeWithTag("duration-confirm").performClick()
        rule.waitUntil(5_000) { exists("duration-error") }
    }

    @Test fun `back pressed in the same frame as the confirm does not close the window`() {
        fake.on("PATCH", path, Answer.problem(409, "SLOT_UNAVAILABLE"))
        val hold = fake.hold("PATCH", path)
        val m = model()
        var dismissed = false
        rule.setOmni { DurationDialog(m, onDismiss = { dismissed = true }) }
        rule.onNodeWithTag("duration-more").performClick()
        rule.onNodeWithTag("duration-reason").performTextInput("longer")
        // Submit and Back with no recomposition between them: the window has not yet seen its busy state.
        @Suppress("DEPRECATION")
        rule.runOnUiThread {
            m.submit()
            ShadowDialog.getLatestDialog().onBackPressed()
        }
        rule.waitForIdle()
        assertFalse(dismissed)
        hold.release()
        rule.waitUntil(5_000) { exists("duration-error") }
    }

    @Test fun `the steppers are disabled while the change is out`() {
        fake.on("PATCH", path, Answer.ok(appt(version = 4)))
        val hold = fake.hold("PATCH", path)
        val m = model()
        rule.setOmni { DurationDialog(m, onDismiss = {}) }
        rule.onNodeWithTag("duration-more").performClick()
        rule.onNodeWithTag("duration-reason").performTextInput("longer")
        rule.onNodeWithTag("duration-confirm").performClick()
        rule.waitUntil(5_000) { m.state.value.busy }
        rule.waitForIdle()
        rule.onNodeWithTag("duration-more").assertIsNotEnabled()
        rule.onNodeWithTag("duration-less").assertIsNotEnabled()
        hold.release()
        rule.waitUntil(5_000) { m.state.value.done }
    }

    @Test fun `the reason is starred and the new end time is not`() {
        val m = model()
        rule.setOmni { DurationDialog(m, onDismiss = {}) }
        rule.onNodeWithTag("duration-reason", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("duration-end", useUnmergedTree = true).assertNotStarred()
    }
}
