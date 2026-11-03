package dev.omni.pilot.members

import androidx.compose.ui.test.assertTextEquals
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
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.Feedback
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class FreeWorkoutDialogTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val give = "/branches/b1/members/m1/free-workouts"
    private val ask = "/branches/b1/members/m1/free-workout-requests"

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun show(role: ActingRole, permission: String, partner: Boolean, tag: String) {
        Feedback.clear()
        val member = MemberPageFixtures.json(partner = if (partner) "m2" to "Lior" else null)
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(member))
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        fake.on("GET", "/branches/b1/members/m1/packages", page(emptyList()))
        fake.on("GET", "/branches/b1/me/card", Answer.ok(StaffFixtures.cardOk))
        val vm = MemberPageViewModel(fake.api, ActingContext(fake.api, "b1", role, MemberFixtures.meAllowing(role, permission)), appScope(), "m1")
        rule.setOmni { MemberPageScreen(vm, onOpenAppointment = {}, onOpenMember = {}, onBook = {}) }
        rule.waitUntil(5_000) { exists("section-upcoming") }
        rule.onNodeWithTag(tag).performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("free-dialog") }
    }

    @Test fun `the confirmation names the member`() {
        show(ActingRole.manager, "credits.grant_free_workout", partner = false, tag = "member-free-give")
        assertFalse("no couples choice without a partner", exists("free-kind-couples"))
        rule.onNodeWithTag("free-reason").performTextInput("Birthday")
        rule.onNodeWithTag("free-submit").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("free-confirm-dialog") }
        rule.onNodeWithTag("free-confirm-body").assertTextEquals(hebrew(K.FREE_CONFIRM_BODY, "name" to "Dana"))
        assertTrue("nothing is sent before the confirmation", fake.requestsTo("POST", give).isEmpty())
    }

    @Test fun `a couples give names both partners`() {
        show(ActingRole.manager, "credits.grant_free_workout", partner = true, tag = "member-free-give")
        rule.onNodeWithTag("free-kind-couples").performClick()
        rule.onNodeWithTag("free-reason").performTextInput("Birthday")
        rule.onNodeWithTag("free-submit").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("free-confirm-dialog") }
        rule.onNodeWithTag("free-confirm-body").assertTextEquals(hebrew(K.FREE_CONFIRM_BODY_COUPLES, "a" to "Dana", "b" to "Lior"))
    }

    @Test fun `confirming sends the give`() {
        fake.on("POST", give, Answer.problem(409, "COUPLE_REQUIRED"))
        show(ActingRole.manager, "credits.grant_free_workout", partner = false, tag = "member-free-give")
        rule.onNodeWithTag("free-reason").performTextInput("Birthday")
        rule.onNodeWithTag("free-submit").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("free-confirm-dialog") }
        rule.onNodeWithTag("free-confirm").performClick()
        rule.waitUntil(5_000) { exists("free-confirm-error") }
        assertEquals(1, fake.requestsTo("POST", give).size)
    }

    @Test fun `an asker has no expiry and no second window`() {
        fake.on("POST", ask, Answer.problem(403, "FORBIDDEN"))
        show(ActingRole.trainer, "credits.request_free_workout", partner = false, tag = "member-free-ask")
        assertFalse(exists("free-date") || exists("free-no-expiry"))
        rule.onNodeWithTag("free-reason").performTextInput("Birthday")
        rule.onNodeWithTag("free-submit").performScrollTo().performClick()
        rule.waitUntil(5_000) { fake.requestsTo("POST", ask).isNotEmpty() }
        assertFalse(exists("free-confirm-dialog"))
    }
}
