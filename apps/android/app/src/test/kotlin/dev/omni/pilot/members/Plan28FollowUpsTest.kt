package dev.omni.pilot.members

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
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
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.editableText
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
import org.robolectric.shadows.ShadowDialog
import dev.omni.pilot.testing.Answer as FakeAnswer

/** Plan 28 follow-ups on the member page (issue 42, Android robustness): one case per behaviour. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class Plan28FollowUpsTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val memberPath = "/branches/b1/members/m1"
    private val couplePath = "/branches/b1/couples/c1"
    private val providersPath = "/branches/b1/providers"

    private val couple =
        """{"id":"c1","member_a":{"member_id":"m1","display_name":"Dana"},"member_b":{"member_id":"m2","display_name":"Lior"},
        |"linked_at":"2026-10-01T08:00:00.000Z","unlinked_at":null,"version":4}""".trimMargin().replace("\n", "")

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun trainers() = page(
        listOf(StaffFixtures.providerJson("s1", "trainer", "Noa"), StaffFixtures.providerJson("s2", "trainer", "Ron")),
    )

    private fun program(member: String) {
        fake.on("GET", memberPath, FakeAnswer.ok(member))
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        fake.on("GET", "$memberPath/packages", page(emptyList()))
        fake.on("GET", "/branches/b1/me/card", FakeAnswer.ok(StaffFixtures.cardOk))
        fake.on("GET", providersPath, trainers())
    }

    private fun showPage(member: String = MemberPageFixtures.json(), role: ActingRole = ActingRole.manager): MemberPageViewModel {
        Feedback.clear()
        program(member)
        val vm = MemberPageViewModel(fake.api, ActingContext(fake.api, "b1", role, MemberFixtures.meFor(role)), appScope(), "m1")
        rule.setOmni { MemberPageScreen(vm, onOpenAppointment = {}, onOpenMember = {}, onBook = {}) }
        rule.waitUntil(5_000) { exists("section-upcoming") || exists("member-error") }
        return vm
    }

    private fun open(button: String, dialog: String) {
        rule.onNodeWithTag(button).performScrollTo().performClick()
        rule.waitUntil(5_000) { exists(dialog) }
    }

    @Suppress("DEPRECATION")
    private fun back() = rule.runOnUiThread { ShadowDialog.getLatestDialog().onBackPressed() }

    // --- Failed reload keeps the page --------------------------------------------------------------------------------

    @Test fun `a failed reload after a good load keeps the sections and shows a banner with retry`() {
        val vm = showPage()
        fake.on("GET", memberPath, FakeAnswer.problem(500, "INTERNAL"), FakeAnswer.ok(MemberPageFixtures.json(name = "Dana B")))
        MemberChanges.changed("m1")
        rule.waitUntil(5_000) { exists("member-error") }
        assertTrue("the sections stay", exists("section-state") && exists("section-upcoming") && exists("member-book"))
        assertTrue(exists("member-retry"))
        rule.onNodeWithTag("member-retry").performScrollTo().performClick()
        rule.waitUntil(5_000) { !exists("member-error") }
        assertTrue(exists("section-state"))
        assertEquals("Dana B", vm.state.value.member?.display_name)
    }

    @Test fun `a failed first load shows the banner with retry and nothing else`() {
        program(MemberPageFixtures.json())
        fake.on("GET", memberPath, FakeAnswer.problem(500, "INTERNAL"), FakeAnswer.ok(MemberPageFixtures.json()))
        val vm = MemberPageViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(), "m1")
        rule.setOmni { MemberPageScreen(vm, onOpenAppointment = {}, onOpenMember = {}, onBook = {}) }
        rule.waitUntil(5_000) { exists("member-error") }
        assertFalse(exists("section-state"))
        rule.onNodeWithTag("member-retry").performClick()
        rule.waitUntil(5_000) { exists("section-state") }
        assertFalse(exists("member-error"))
    }

    // --- Unlink window's couple read ---------------------------------------------------------------------------------

    @Test fun `a failed couple read in the unlink window offers retry and a good read enables the confirm`() {
        fake.on("GET", couplePath, FakeAnswer.problem(500, "INTERNAL"), FakeAnswer.ok(couple))
        showPage(MemberPageFixtures.json(partner = "m2" to "Lior"))
        open("partner-unlink", "unlink-dialog")
        rule.waitUntil(5_000) { exists("unlink-load-error") }
        rule.onNodeWithTag("unlink-confirm").assertIsNotEnabled()
        rule.onNodeWithTag("unlink-retry").performScrollTo().performClick()
        // The retry clears the error before its request goes out, so wait for the request, not only for the error to go.
        rule.waitUntil(5_000) { fake.requestsTo("GET", couplePath).size == 2 && !exists("unlink-load-error") }
        assertEquals(2, fake.requestsTo("GET", couplePath).size)
    }

    // --- Providers read failure --------------------------------------------------------------------------------------

    @Test fun `a failed providers read shows only the error and retry, not also none`() {
        showPage()
        fake.on("GET", providersPath, FakeAnswer.problem(500, "INTERNAL"), trainers())
        open("reassign-open", "reassign-dialog")
        assertTrue(exists("reassign-error"))
        assertFalse("none is not shown beside the error", exists("reassign-none"))
        assertTrue(exists("reassign-retry"))
        rule.onNodeWithTag("reassign-retry").performClick()
        rule.waitUntil(5_000) { exists("trainer-s2") }
        assertFalse(exists("reassign-error"))
        assertFalse(exists("reassign-retry"))
    }

    @Test fun `a failed providers read in the consultant window shows only the error and retry, not also none`() {
        showPage(MemberPageFixtures.json(consultant = null))
        fake.on("GET", providersPath, FakeAnswer.problem(500, "INTERNAL"), page(listOf(StaffFixtures.providerJson("c9", "consultant", "Gal"))))
        open("consultant-open", "consultant-dialog")
        assertTrue(exists("consultant-error"))
        assertFalse("none is not shown beside the error", exists("consultant-none"))
        assertTrue(exists("consultant-retry"))
        rule.onNodeWithTag("consultant-retry").performClick()
        rule.waitUntil(5_000) { exists("consultant-c9") }
        assertFalse(exists("consultant-error"))
        assertFalse(exists("consultant-retry"))
    }

    // --- Error focus and system Back ---------------------------------------------------------------------------------

    @Test fun `reassign focuses the pick first, then the reason`() {
        showPage()
        open("reassign-open", "reassign-dialog")
        rule.onNodeWithTag("reassign-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("reassign-pick-error") }
        rule.waitForIdle()
        rule.onNodeWithTag("reassign-pick-error").assertIsFocused()
        rule.onNodeWithTag("trainer-s2").performClick()
        rule.onNodeWithTag("reassign-confirm").performScrollTo().performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("reassign-reason").assertIsFocused()
        assertEquals(0, fake.requestsTo("POST", "$memberPath/trainer-assignments").size)
    }

    @Test fun `consultant focuses the pick first, then the reason`() {
        showPage(MemberPageFixtures.json(consultant = null))
        fake.on("GET", providersPath, page(listOf(StaffFixtures.providerJson("c9", "consultant", "Gal"))))
        open("consultant-open", "consultant-dialog")
        rule.onNodeWithTag("consultant-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("consultant-pick-error") }
        rule.waitForIdle()
        rule.onNodeWithTag("consultant-pick-error").assertIsFocused()
        rule.onNodeWithTag("consultant-c9").performClick()
        rule.onNodeWithTag("consultant-confirm").performScrollTo().performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("consultant-reason").assertIsFocused()
    }

    private fun consultantTitle(assigned: String?, key: String) {
        showPage(MemberPageFixtures.json(consultant = assigned))
        fake.on("GET", providersPath, page(listOf(StaffFixtures.providerJson("c9", "consultant", "Gal"))))
        open("consultant-open", "consultant-dialog")
        val inDialog = hasAnyAncestor(hasTestTag("consultant-dialog"))
        assertTrue(rule.onAllNodes(hasText(hebrew(key)) and inDialog).fetchSemanticsNodes().isNotEmpty())
    }

    @Test fun `the consultant window is titled change when one is assigned`() = consultantTitle("c1", K.CONSULTANT_ACTION)

    @Test fun `the consultant window is titled choose when none is assigned`() = consultantTitle(null, K.BOOKING_CHOOSE_CONSULTANT)

    @Test fun `unlink focuses the reason`() {
        fake.on("GET", couplePath, FakeAnswer.ok(couple))
        showPage(MemberPageFixtures.json(partner = "m2" to "Lior"))
        open("partner-unlink", "unlink-dialog")
        rule.waitUntil(5_000) { fake.requestsTo("GET", couplePath).isNotEmpty() }
        rule.waitForIdle()
        rule.onNodeWithTag("unlink-confirm").performScrollTo().performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("unlink-reason").assertIsFocused()
        assertEquals(0, fake.requestsTo("POST", "$couplePath/unlink").size)
    }

    @Test fun `stop focuses the reason for a manager`() {
        StandingFixtures.program(fake, StandingFixtures.seriesJson())
        showPage()
        open("series-stop-sr1", "stop-dialog")
        rule.onNodeWithTag("stop-confirm").performScrollTo().performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("stop-reason").assertIsFocused()
    }

    @Test fun `system back closes each member window when nothing is out`() {
        fake.on("GET", couplePath, FakeAnswer.ok(couple))
        StandingFixtures.program(fake, StandingFixtures.seriesJson())
        showPage(MemberPageFixtures.json(partner = "m2" to "Lior"))
        fake.on(
            "GET", providersPath,
            page(
                listOf(
                    StaffFixtures.providerJson("s1", "trainer", "Noa"), StaffFixtures.providerJson("s2", "trainer", "Ron"),
                    StaffFixtures.providerJson("c9", "consultant", "Gal"),
                ),
            ),
        )
        for ((button, dialog) in listOf(
            "reassign-open" to "reassign-dialog", "consultant-open" to "consultant-dialog",
            "partner-unlink" to "unlink-dialog", "series-stop-sr1" to "stop-dialog",
        )) {
            open(button, dialog)
            back()
            rule.waitUntil(5_000) { !exists(dialog) }
        }
    }

    @Test fun `system back is ignored on a window while its write is out`() {
        showPage()
        fake.on("POST", "$memberPath/trainer-assignments", FakeAnswer.problem(409, "PROVIDER_UNAVAILABLE"))
        val hold = fake.hold("POST", "$memberPath/trainer-assignments")
        open("reassign-open", "reassign-dialog")
        rule.onNodeWithTag("trainer-s2").performClick()
        rule.onNodeWithTag("reassign-reason").performTextInput("Moved")
        rule.onNodeWithTag("reassign-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { hold.isReached }
        rule.waitForIdle()
        back()
        rule.waitForIdle()
        assertTrue(exists("reassign-dialog"))
        hold.release()
        rule.waitUntil(5_000) { exists("reassign-error") }
        back()
        rule.waitUntil(5_000) { !exists("reassign-dialog") }
    }

    @Test fun `back pressed in the same frame as the confirm does not close the window`() {
        val vm = showPage()
        fake.on("POST", "$memberPath/trainer-assignments", FakeAnswer.problem(409, "PROVIDER_UNAVAILABLE"))
        val hold = fake.hold("POST", "$memberPath/trainer-assignments")
        open("reassign-open", "reassign-dialog")
        rule.onNodeWithTag("trainer-s2").performClick()
        rule.onNodeWithTag("reassign-reason").performTextInput("Moved")
        val model = (vm.packageWindow.value as PackageWindow.Reassign).model
        // Submit and Back with no recomposition between them: the window has not yet seen its busy state.
        @Suppress("DEPRECATION")
        rule.runOnUiThread {
            model.submit()
            ShadowDialog.getLatestDialog().onBackPressed()
        }
        rule.waitForIdle()
        assertTrue(exists("reassign-dialog"))
        hold.release()
        rule.waitUntil(5_000) { exists("reassign-error") }
    }

    // --- Reason field ------------------------------------------------------------------------------------------------

    @Test fun `the reason field takes several lines and stops at 500 characters`() {
        showPage()
        open("reassign-open", "reassign-dialog")
        // Expo's field is multiline (minimum height 120): about three lines tall, not one.
        rule.onNodeWithTag("reassign-reason").assertHeightIsAtLeast(100.dp)
        rule.onNodeWithTag("reassign-reason").performTextInput("one\ntwo")
        assertEquals("one\ntwo", rule.onNodeWithTag("reassign-reason").editableText())
        rule.onNodeWithTag("reassign-reason").performTextInput("x".repeat(600))
        assertEquals(500, rule.onNodeWithTag("reassign-reason").editableText().length)
    }

    @Test fun `the consultant window's reason field takes several lines and stops at 500 characters`() {
        showPage(MemberPageFixtures.json(consultant = null))
        fake.on("GET", providersPath, page(listOf(StaffFixtures.providerJson("c9", "consultant", "Gal"))))
        open("consultant-open", "consultant-dialog")
        rule.onNodeWithTag("consultant-reason").assertHeightIsAtLeast(100.dp)
        rule.onNodeWithTag("consultant-reason").performTextInput("one\ntwo")
        assertEquals("one\ntwo", rule.onNodeWithTag("consultant-reason").editableText())
        rule.onNodeWithTag("consultant-reason").performTextInput("x".repeat(600))
        assertEquals(500, rule.onNodeWithTag("consultant-reason").editableText().length)
    }

    // --- Inactive member (D098) --------------------------------------------------------------------------------------

    @Test fun `an inactive member shows the one badge line Expo shows and no other explanation`() {
        showPage(MemberPageFixtures.json(active = false))
        val text = rule.onNodeWithTag("member-inactive").fetchSemanticsNode().config[SemanticsProperties.Text].joinToString("") { it.text }
        assertEquals(hebrew(K.MEMBER_BADGE_INACTIVE), text)
    }
}
