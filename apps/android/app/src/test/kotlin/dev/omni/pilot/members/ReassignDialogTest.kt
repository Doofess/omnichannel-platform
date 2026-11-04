package dev.omni.pilot.members

import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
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
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import dev.omni.pilot.testing.Answer as FakeAnswer

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class ReassignDialogTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val path = "/branches/b1/members/m1/trainer-assignments"

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun show(member: String): MemberPageViewModel {
        Feedback.clear()
        fake.on("GET", "/branches/b1/members/m1", FakeAnswer.ok(member))
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        fake.on("GET", "/branches/b1/members/m1/packages", page(emptyList()))
        fake.on("GET", "/branches/b1/me/card", FakeAnswer.ok(StaffFixtures.cardOk))
        fake.on(
            "GET", "/branches/b1/providers",
            FakeAnswer.ok(
                """[{"id":"s1","display_name":"Noa","provider_profiles":[{"id":"pp1","branch_id":"b1","kind":"trainer","enabled":true}]},
                |{"id":"s2","display_name":"Ron","provider_profiles":[{"id":"pp2","branch_id":"b1","kind":"trainer","enabled":true}]}]""".trimMargin(),
            ),
        )
        val vm = MemberPageViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(), "m1")
        rule.setOmni { MemberPageScreen(vm, onOpenAppointment = {}, onOpenMember = {}, onBook = {}) }
        rule.waitUntil(5_000) { exists("section-upcoming") || exists("member-error") }
        rule.onNodeWithTag("reassign-open").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("reassign-dialog") }
        return vm
    }

    @Test fun `the couple note shows only for a linked member`() {
        show(MemberPageFixtures.json())
        assertFalse(exists("reassign-couple-note"))
        assertTrue(exists("trainer-s2"))
        assertFalse(exists("trainer-s1"))
        rule.onNodeWithTag("trainer-s2").assertHeightIsAtLeast(48.dp)
    }

    @Test fun `the couple note shows for a linked member`() {
        show(MemberPageFixtures.json(partner = "m2" to "Lior"))
        assertTrue(exists("reassign-couple-note"))
    }

    @Test fun `a refused reassign shows the error and no feedback`() {
        fake.on("POST", path, FakeAnswer.problem(409, "PROVIDER_UNAVAILABLE"))
        show(MemberPageFixtures.json())
        rule.onNodeWithTag("trainer-s2").performClick()
        rule.onNodeWithTag("reassign-reason").performTextInput("Moved")
        rule.onNodeWithTag("reassign-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("reassign-error") }
        assertTrue(exists("reassign-dialog"))
        assertNull(Feedback.message.value)
        assertEquals(1, fake.requestsTo("POST", path).size)
    }
}
