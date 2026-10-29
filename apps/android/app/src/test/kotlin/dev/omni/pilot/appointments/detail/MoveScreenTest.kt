package dev.omni.pilot.appointments.detail

import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.detail.DetailFixtures.PATH
import dev.omni.pilot.appointments.detail.DetailFixtures.appt
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.start
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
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
class MoveScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val mon9 = "2026-11-02T07:00:00.000Z"

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    @Test fun `a time and a reason are asked for before the confirm window opens`() {
        fake.on("GET", PATH, Answer.ok(appt()))
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start(mon9)))))
        fake.on("POST", "$PATH/move", Answer.ok(appt(version = 4)))
        val vm = MoveViewModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.me), "a1",
            today = { LocalDate.of(2026, 11, 1) },
        )
        var done = 0
        rule.setOmni { MoveScreen(vm, onDone = { done++ }, onBack = {}) }
        rule.waitUntil(5_000) { exists("time-$mon9") }
        rule.onNodeWithTag("move-open").performClick()
        assertTrue(exists("move-time-required"))
        rule.onNodeWithTag("time-$mon9").performClick()
        rule.onNodeWithTag("move-open").performClick()
        rule.waitUntil(5_000) { rule.onAllNodesWithText(hebrew(K.COMMON_REASON_REQUIRED)).fetchSemanticsNodes().isNotEmpty() }
        assertFalse(exists("move-dialog"))
        rule.onNodeWithTag("move-reason").performTextInput("room closed")
        rule.onNodeWithTag("move-open").performClick()
        rule.waitUntil(5_000) { exists("move-dialog") }
        rule.onNodeWithTag("move-confirm").performClick()
        rule.waitUntil(5_000) { done == 1 }
        val body = fake.requestsTo("POST", "$PATH/move").single().body
        assertTrue(body, """"reason":"room closed"""" in body)
        assertEquals(1, fake.requestsTo("POST", "$PATH/move").size)
    }
}
