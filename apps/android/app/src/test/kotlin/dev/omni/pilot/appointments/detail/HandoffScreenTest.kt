package dev.omni.pilot.appointments.detail

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CoroutineScope
import dev.omni.pilot.shell.popEntry
import androidx.navigation.compose.rememberNavController
import androidx.navigation.compose.composable
import androidx.navigation.compose.NavHost
import org.robolectric.shadows.ShadowDialog
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Scaffold
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.detail.DetailFixtures.PATH
import dev.omni.pilot.appointments.detail.DetailFixtures.appt
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.member.MemberFixtures.start
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.FeedbackHost
import java.time.LocalDate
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
class HandoffScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val mon9 = "2026-11-02T07:00:00.000Z"
    private val mon10 = "2026-11-02T08:00:00.000Z"

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun prov(id: String, name: String) =
        """{"id":"$id","display_name":"$name","provider_profiles":[{"id":"pp-$id","branch_id":"b1","kind":"trainer","enabled":true}]}"""

    private fun vm() = MoveViewModel(
        fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meStaff(ActingRole.manager)), "a1", MoveMode.Handoff,
        today = { LocalDate.of(2026, 11, 1) },
    )

    private fun program(trainers: List<String> = listOf(prov("s1", "Noa"), prov("s2", "Eli"))) {
        fake.on("GET", PATH, Answer.ok(appt(version = 3)))
        fake.on("GET", "/branches/b1/providers", page(trainers))
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start(mon9, "draft"), start(mon10)))))
        fake.on("POST", "$PATH/move", Answer.ok(appt(version = 4)))
    }

    @Test fun `trainer first, then published times only, then the confirm window names both`() {
        program()
        var done = 0
        rule.setOmni { MoveScreen(vm(), onDone = { done++ }) }
        rule.waitUntil(5_000) { exists("trainer-s2") }
        assertTrue(exists("handoff"))
        assertFalse("the current trainer is not offered", exists("trainer-s1"))
        assertFalse("no times before a trainer is picked", exists("week-header"))
        rule.onNodeWithTag("handoff-open").performClick()
        rule.waitUntil(5_000) { exists("handoff-trainer-required") }
        rule.onNodeWithTag("trainer-s2").performClick()
        rule.waitUntil(5_000) { exists("time-$mon10") }
        assertFalse("draft starts are not shown", exists("time-$mon9"))
        rule.onNodeWithTag("handoff-open").performClick()
        assertTrue(exists("handoff-time-required"))
        rule.onNodeWithTag("time-$mon10").performClick()
        rule.onNodeWithTag("handoff-open").performClick()
        rule.waitUntil(5_000) { rule.onAllNodesWithText(hebrew(K.COMMON_REASON_REQUIRED)).fetchSemanticsNodes().isNotEmpty() }
        assertFalse(exists("handoff-dialog"))
        rule.onNodeWithTag("handoff-reason").performTextInput("covering a trip")
        rule.onNodeWithTag("handoff-open").performClick()
        rule.waitUntil(5_000) { exists("handoff-dialog") }
        assertTrue(exists("handoff-summary"))
        val summaryText = rule.onNodeWithTag("handoff-summary").fetchSemanticsNode().config
            .getOrNull(SemanticsProperties.Text)?.joinToString { it.text }.orEmpty()
        assertTrue("the confirm names the new trainer: $summaryText", "Eli" in summaryText)
        rule.onAllNodesWithText(hebrew(K.HANDOFF_NOTIFY)).fetchSemanticsNodes().let { assertTrue(it.isNotEmpty()) }
        rule.onNodeWithTag("handoff-confirm").performClick()
        rule.waitUntil(5_000) { done == 1 }
        val body = fake.requestsTo("POST", "$PATH/move").single().body
        assertTrue(body, """"provider_staff_id":"s2"""" in body)
        assertEquals(1, fake.requestsTo("POST", "$PATH/move").size)
    }

    @Test fun `the member overlap window offers a hand-off label, not the booking one`() {
        program()
        val extra = """"overlap_confirmation":"tok-1","conflicts":[{"appointment_id":"x1","starts_at":"2026-11-02T07:00:00Z","ends_at":"2026-11-02T08:00:00Z"}]"""
        fake.on("POST", "$PATH/move", Answer.problem(409, "MEMBER_OVERLAP_CONFIRMATION_REQUIRED", extra), Answer.ok(appt(version = 4)))
        rule.setOmni { MoveScreen(vm(), onDone = {}) }
        rule.waitUntil(5_000) { exists("trainer-s2") }
        rule.onNodeWithTag("trainer-s2").performClick()
        rule.waitUntil(5_000) { exists("time-$mon10") }
        rule.onNodeWithTag("time-$mon10").performClick()
        rule.onNodeWithTag("handoff-reason").performTextInput("covering a trip")
        rule.onNodeWithTag("handoff-open").performClick()
        rule.waitUntil(5_000) { exists("handoff-confirm") }
        rule.onNodeWithTag("handoff-confirm").performClick()
        rule.waitUntil(5_000) { exists("handoff-overlap-confirm") }
        rule.onNodeWithTag("handoff-overlap-confirm").assertTextContains(hebrew(K.HANDOFF_OVERLAP_CONFIRM))
        assertTrue(rule.onAllNodesWithText(hebrew(K.APPOINTMENTS_OVERLAP_CONFIRM)).fetchSemanticsNodes().isEmpty())
    }

    @Config(sdk = [35], qualifiers = "w400dp-h360dp")
    @Test fun `after a hand-off the detail page shows the success note clear of its action buttons`() {
        val actions = """["move","handoff","duration","cancel"]"""
        program()
        fake.on("GET", PATH, Answer.ok(appt(version = 3, actions = actions)))
        Feedback.clear()
        val detail = AppointmentDetailViewModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meStaff(ActingRole.manager)), "a1",
            external = { false }, scope = CoroutineScope(Dispatchers.Unconfined),
        )
        // The real path: the detail opens the hand-off page, which pops itself once done, and the note shows over the detail.
        rule.setOmni {
            val nav = rememberNavController()
            Scaffold(snackbarHost = { FeedbackHost() }) { pad ->
                Box(Modifier.padding(pad)) {
                    NavHost(nav, "detail") {
                        composable("detail") {
                            AppointmentDetailScreen(detail, onMove = {}, onHandoff = { nav.navigate("handoff") })
                        }
                        composable("handoff") { entry ->
                            MoveScreen(vm(), onDone = { nav.popEntry(entry) })
                        }
                    }
                }
            }
        }
        rule.waitUntil(5_000) { exists("handoff-open") }
        rule.onNodeWithTag("handoff-open").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("handoff") && exists("trainer-s2") && !exists("appointment-detail") }
        rule.onNodeWithTag("trainer-s2").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("time-$mon10") }
        rule.onNodeWithTag("time-$mon10").performScrollTo().performClick()
        rule.onNodeWithTag("handoff-reason").performScrollTo().performTextInput("covering a trip")
        rule.onNodeWithTag("handoff-open").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("handoff-dialog") }
        rule.onNodeWithTag("handoff-confirm").performClick()
        // The hand-off page is gone and the detail page is the one under the note.
        rule.waitUntil(5_000) { exists("feedback") && exists("appointment-detail") && !exists("handoff") }
        rule.waitForIdle()
        // scroll to the very end, as a user would
        rule.onNode(hasScrollAction()).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 100_000f) }
        rule.waitForIdle()
        val note = rule.onNodeWithTag("feedback").getBoundsInRoot()
        for (tag in listOf("move-open", "handoff-open", "duration-open", "cancel-open")) {
            val button = rule.onNodeWithTag(tag).getBoundsInRoot()
            assertTrue("$tag spans ${button.top}..${button.bottom}, the note ${note.top}..${note.bottom}", button.bottom <= note.top || button.top >= note.bottom)
        }
        Feedback.clear()
    }

    @Test fun `says so when there is no other trainer`() {
        program(listOf(prov("s1", "Noa")))
        rule.setOmni { MoveScreen(vm(), onDone = {}) }
        rule.waitUntil(5_000) { exists("handoff-none") }
    }

    @Test fun `says so when nothing is free in the coming month`() {
        program()
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start(mon9, "draft")))))
        rule.setOmni { MoveScreen(vm(), onDone = {}) }
        rule.waitUntil(5_000) { exists("trainer-s2") }
        rule.onNodeWithTag("trainer-s2").performClick()
        rule.waitUntil(5_000) { exists("week-none-soon") }
        assertFalse(exists("week-jumped"))
    }

    @Test fun `opens on a later week with a banner when the first published time is not this week`() {
        program()
        val tue10Nov = "2026-11-10T07:00:00.000Z"
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start(tue10Nov)))))
        rule.setOmni { MoveScreen(vm(), onDone = {}) }
        rule.waitUntil(5_000) { exists("trainer-s2") }
        rule.onNodeWithTag("trainer-s2").performClick()
        rule.waitUntil(5_000) { exists("week-jumped") }
        rule.waitUntil(5_000) { exists("time-$tue10Nov") }
        assertFalse(exists("week-none-soon"))
    }

    @Test fun `a failed trainers read shows an error and retry reloads`() {
        program()
        fake.on("GET", "/branches/b1/providers", Answer.NetworkFailure, page(listOf(prov("s1", "Noa"), prov("s2", "Eli"))))
        rule.setOmni { MoveScreen(vm(), onDone = {}) }
        rule.waitUntil(5_000) { exists("handoff-error") }
        assertTrue(exists("handoff-retry"))
        assertFalse("a failed read is not 'no other trainer'", exists("handoff-none"))
        rule.onNodeWithTag("handoff-retry").performClick()
        rule.waitUntil(5_000) { exists("trainer-s2") }
        assertFalse(exists("handoff-error"))
        assertFalse(exists("handoff-retry"))
        assertFalse(exists("handoff-none"))
    }

    @Test fun `Back while the hand-off is out does not close the window`() {
        program()
        fake.on("POST", "$PATH/move", Answer.problem(409, "SLOT_GONE"))
        val hold = fake.hold("POST", "$PATH/move")
        rule.setOmni { MoveScreen(vm(), onDone = {}) }
        rule.waitUntil(5_000) { exists("trainer-s2") }
        rule.onNodeWithTag("trainer-s2").performClick()
        rule.waitUntil(5_000) { exists("time-$mon10") }
        rule.onNodeWithTag("time-$mon10").performClick()
        rule.onNodeWithTag("handoff-reason").performTextInput("covering a trip")
        rule.onNodeWithTag("handoff-open").performClick()
        rule.waitUntil(5_000) { exists("handoff-dialog") }
        rule.onNodeWithTag("handoff-confirm").performClick()
        rule.waitUntil(5_000) { hold.isReached }
        @Suppress("DEPRECATION")
        rule.runOnUiThread { ShadowDialog.getLatestDialog().onBackPressed() }
        rule.waitForIdle()
        assertTrue("the window stays while the write is out", exists("handoff-dialog"))
        hold.release()
        rule.waitUntil(5_000) { !exists("handoff-dialog") }
    }

    @Test fun `the new trainer, the time and the reason are starred, a trainer chip is not`() {
        program()
        rule.setOmni { MoveScreen(vm(), onDone = {}) }
        rule.waitUntil(5_000) { exists("trainer-s2") }
        rule.onNodeWithTag("handoff-choose", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("handoff-reason", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("trainer-s2", useUnmergedTree = true).assertNotStarred()
        rule.onNodeWithTag("trainer-s2").performClick()
        rule.waitUntil(5_000) { exists("time-$mon10") }
        rule.onNodeWithTag("handoff-choose-time", useUnmergedTree = true).assertStarred()
    }
}
