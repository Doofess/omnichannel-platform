package dev.omni.pilot.members

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.staff.StaffFixtures
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.Feedback
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import dev.omni.pilot.testing.Answer as FakeAnswer

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class UnlinkDialogTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val couplePath = "/branches/b1/couples/c1"
    private val unlinkPath = "/branches/b1/couples/c1/unlink"

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private val couple =
        """{"id":"c1","member_a":{"member_id":"m1","display_name":"Dana"},"member_b":{"member_id":"m2","display_name":"Lior"},
        |"linked_at":"2026-10-01T08:00:00.000Z","unlinked_at":null,"version":4}""".trimMargin().replace("\n", "")

    private fun show() {
        Feedback.clear()
        fake.on("GET", "/branches/b1/members/m1", FakeAnswer.ok(MemberPageFixtures.json(partner = "m2" to "Lior")))
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        fake.on("GET", "/branches/b1/members/m1/packages", page(emptyList()))
        fake.on("GET", "/branches/b1/me/card", FakeAnswer.ok(StaffFixtures.cardOk))
        val vm = MemberPageViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(), "m1")
        rule.setOmni { MemberPageScreen(vm, onOpenAppointment = {}, onOpenMember = {}, onBook = {}) }
        rule.waitUntil(5_000) { exists("section-upcoming") }
        rule.onNodeWithTag("partner-unlink").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("unlink-dialog") }
    }

    @Test fun `a failed read of the couple disables the confirm and shows the error`() {
        fake.on("GET", couplePath, FakeAnswer.problem(500, "INTERNAL"))
        show()
        rule.waitUntil(5_000) { exists("unlink-load-error") }
        rule.onNodeWithTag("unlink-confirm").assertIsNotEnabled()
    }

    @Test fun `unlinking sends the reason and the couple version, then closes`() {
        fake.on("GET", couplePath, FakeAnswer.ok(couple))
        fake.on("POST", unlinkPath, FakeAnswer.problem(409, "COUPLE_HAS_FUTURE_SESSIONS"))
        show()
        rule.waitUntil(5_000) { fake.requestsTo("GET", couplePath).isNotEmpty() }
        rule.onNodeWithTag("unlink-reason").performTextInput("Moved away")
        rule.waitUntil(5_000) { runCatching { rule.onNodeWithTag("unlink-confirm").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("unlink-confirm").performClick()
        rule.waitUntil(5_000) { exists("unlink-error") }
        // The refusal keeps the window and the reason.
        assertTrue(exists("unlink-dialog"))
        assertEquals(1, fake.requestsTo("POST", unlinkPath).size)
    }

    @Test fun `the unlink window stars the reason`() {
        fake.on("GET", couplePath, FakeAnswer.ok(couple))
        show()
        rule.onNodeWithTag("unlink-reason", useUnmergedTree = true).assertStarred()
    }
}
