package dev.omni.pilot.members

import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.staff.StaffFixtures
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.setOmni
import androidx.compose.ui.test.assertTextContains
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
class RequestAnswerDialogTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val withdraw = "/branches/b1/couple-requests/r1/withdraw"
    private val memberPath = "/branches/b1/members/m1"

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun open(problem: String) {
        fake.on("GET", memberPath, FakeAnswer.ok(MemberPageFixtures.json(request = MemberPageFixtures.requestJson())), FakeAnswer.ok(MemberPageFixtures.json()))
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        fake.on("GET", "/branches/b1/members/m1/packages", page(emptyList()))
        fake.on("GET", "/branches/b1/me/card", FakeAnswer.ok(StaffFixtures.cardOk))
        fake.on("POST", withdraw, FakeAnswer.problem(409, problem))
        val vm = MemberPageViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.consultant, MemberFixtures.me), appScope(), "m1")
        rule.setOmni { MemberPageScreen(vm, onOpenAppointment = {}, onOpenMember = {}, onBook = {}) }
        rule.waitUntil(5_000) { exists("request-withdraw") }
        rule.onNodeWithTag("request-withdraw").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("request-dialog") }
        rule.onNodeWithTag("request-confirm").performClick()
        rule.waitUntil(5_000) { exists("request-error") }
        rule.waitUntil(5_000) { fake.requestsTo("GET", memberPath).size >= 2 }
        rule.waitForIdle()
    }

    @Test fun `a closed request keeps its window open with the text, and cannot be confirmed again`() {
        open("COUPLE_REQUEST_CLOSED")
        assertTrue(exists("request-dialog"))
        rule.onNodeWithTag("request-error").assertTextContains(Strings.errorMessage("COUPLE_REQUEST_CLOSED", StringContext(Lang.he, Form.slash))!!, substring = true)
        rule.onNodeWithTag("request-confirm").assertIsNotEnabled()
        assertEquals(1, fake.requestsTo("POST", withdraw).size)
        rule.onNodeWithTag("request-back").performClick()
        rule.waitUntil(5_000) { !exists("request-dialog") }
    }

    @Test fun `a version conflict that leaves no request closes the window`() {
        fake.on("GET", memberPath, FakeAnswer.ok(MemberPageFixtures.json(request = MemberPageFixtures.requestJson())), FakeAnswer.ok(MemberPageFixtures.json()))
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        fake.on("GET", "/branches/b1/members/m1/packages", page(emptyList()))
        fake.on("GET", "/branches/b1/me/card", FakeAnswer.ok(StaffFixtures.cardOk))
        fake.on("POST", withdraw, FakeAnswer.problem(409, "VERSION_CONFLICT"))
        val vm = MemberPageViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.consultant, MemberFixtures.me), appScope(), "m1")
        rule.setOmni { MemberPageScreen(vm, onOpenAppointment = {}, onOpenMember = {}, onBook = {}) }
        rule.waitUntil(5_000) { exists("request-withdraw") }
        rule.onNodeWithTag("request-withdraw").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("request-dialog") }
        rule.onNodeWithTag("request-confirm").performClick()
        rule.waitUntil(5_000) { !exists("request-dialog") }
    }
}
