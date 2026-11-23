package dev.omni.pilot.appointments.detail

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import org.robolectric.shadows.ShadowDialog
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
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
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
        rule.setOmni { MoveScreen(vm, onDone = { done++ }) }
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

    @Test fun `slot gone reloads the times and clears the chip`() {
        val mon9half = "2026-11-02T07:30:00.000Z"
        fake.on("GET", PATH, Answer.ok(appt()))
        val calls = AtomicInteger()
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        fake.on("GET", "/branches/b1/availability") {
            if (calls.incrementAndGet() == 1) {
                Answer.ok(MemberFixtures.availability(listOf(start(mon9), start(mon9half))))
            } else {
                // The read after the refusal is late: the confirm window has already left the screen.
                entered.countDown()
                release.await(10, TimeUnit.SECONDS)
                Answer.ok(MemberFixtures.availability(listOf(start(mon9half))))
            }
        }
        fake.on("POST", "$PATH/move", Answer.problem(409, "SLOT_GONE"))
        val vm = MoveViewModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.me), "a1",
            today = { LocalDate.of(2026, 11, 1) },
        )
        rule.setOmni { MoveScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("time-$mon9") }
        rule.onNodeWithTag("time-$mon9").performClick()
        rule.onNodeWithTag("move-reason").performTextInput("room closed")
        rule.onNodeWithTag("move-open").performClick()
        rule.waitUntil(5_000) { exists("move-dialog") }
        rule.onNodeWithTag("move-confirm").performClick()
        // The second read follows the refusal: the test thread drives the screen, so it waits by polling, not by blocking.
        rule.waitUntil(5_000) { entered.count == 0L }
        rule.waitForIdle()
        release.countDown()
        rule.waitUntil(5_000) { !exists("time-$mon9") && exists("time-$mon9half") }
        assertFalse(exists("move-dialog"))
    }

    @Test fun `Back while the move is out does not close the window`() {
        fake.on("GET", PATH, Answer.ok(appt()))
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start(mon9)))))
        fake.on("POST", "$PATH/move", Answer.problem(409, "SLOT_GONE"))
        val hold = fake.hold("POST", "$PATH/move")
        val vm = MoveViewModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.me), "a1",
            today = { LocalDate.of(2026, 11, 1) },
        )
        rule.setOmni { MoveScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("time-$mon9") }
        rule.onNodeWithTag("time-$mon9").performClick()
        rule.onNodeWithTag("move-reason").performTextInput("room closed")
        rule.onNodeWithTag("move-open").performClick()
        rule.waitUntil(5_000) { exists("move-dialog") }
        rule.onNodeWithTag("move-confirm").performClick()
        rule.waitUntil(5_000) { hold.isReached }
        @Suppress("DEPRECATION")
        rule.runOnUiThread { ShadowDialog.getLatestDialog().onBackPressed() }
        rule.waitForIdle()
        assertTrue("the window stays while the write is out", exists("move-dialog"))
        hold.release()
        rule.waitUntil(5_000) { !exists("move-dialog") }
    }

    @Test fun `there is no Back button, Android back is left to the host`() {
        fake.on("GET", PATH, Answer.ok(appt()))
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start(mon9)))))
        val vm = MoveViewModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.me), "a1",
            today = { LocalDate.of(2026, 11, 1) },
        )
        rule.setOmni { MoveScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("time-$mon9") }
        rule.onNodeWithTag("move-back").assertDoesNotExist()
    }

    @Test fun `the time and the reason are starred, the week header is not`() {
        fake.on("GET", PATH, Answer.ok(appt()))
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start(mon9)))))
        val vm = MoveViewModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.me), "a1",
            today = { LocalDate.of(2026, 11, 1) },
        )
        rule.setOmni { MoveScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("time-$mon9") }
        rule.onNodeWithTag("move-choose-time", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("move-reason", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("week-header", useUnmergedTree = true).assertNotStarred()
    }
}
