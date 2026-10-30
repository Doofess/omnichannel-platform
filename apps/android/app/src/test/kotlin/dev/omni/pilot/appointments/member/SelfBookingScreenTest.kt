package dev.omni.pilot.appointments.member

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.OfferedStart
import dev.omni.pilot.api.model.OfferedStartState
import dev.omni.pilot.appointments.TimeChips
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.member.MemberFixtures.start
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class SelfBookingScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val mon9 = "2026-11-02T07:00:00.000Z"
    private val mon10 = "2026-11-02T08:00:00.000Z"

    private fun screenVm(): SelfBookingViewModel {
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(MemberFixtures.type())))
        fake.on("GET", "/branches/b1/providers", page(listOf(MemberFixtures.provider())))
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start(mon9), start(mon10)))))
        return SelfBookingViewModel(fake.api, MemberFixtures.acting(fake), today = { MemberFixtures.today })
    }

    @Test fun `chips show draft-free published times in HH-mm`() {
        val starts = listOf(
            OfferedStart(mon9, OfferedStartState.PUBLISHED_LOCKED, "p1", "w1"),
            OfferedStart(mon10, OfferedStartState.DRAFT, "p1", null),
        )
        rule.setOmni { TimeChips(starts, selected = null, onSelect = {}, showDraft = false) }
        // Asia/Jerusalem in winter is UTC+2.
        rule.onNodeWithText("09:00").assertIsDisplayed()
        rule.onNodeWithText("10:00").assertIsDisplayed()
        assertEquals("a member's chips carry no draft marker", 0, rule.onAllNodesWithText(hebrew(K.APPOINTMENTS_DRAFT_TAG)).fetchSemanticsNodes().size)
    }

    @Test fun `a draft is marked only when asked for`() {
        val starts = listOf(OfferedStart(mon10, OfferedStartState.DRAFT, "p1", null))
        rule.setOmni { TimeChips(starts, selected = null, onSelect = {}, showDraft = true) }
        rule.onNodeWithText(hebrew(K.APPOINTMENTS_DRAFT_TAG)).assertIsDisplayed()
    }

    @Test fun `the screen offers the published times of the first day with one`() {
        val vm = screenVm()
        rule.setOmni { SelfBookingScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("time-$mon9")).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithText("09:00").assertIsDisplayed()
        rule.onNodeWithText("10:00").assertIsDisplayed()
        assertTrue(rule.onAllNodes(hasTestTag("book-open")).fetchSemanticsNodes().isEmpty())
    }

    @Test fun `confirm opens a centred window with the summary`() {
        val vm = screenVm()
        rule.setOmni { SelfBookingScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("time-$mon9")).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("time-$mon9").performClick()
        rule.onNodeWithTag("book-open").performClick()
        rule.onNodeWithTag("book-dialog").assertIsDisplayed()
        val day = hebrew(
            K.CALENDAR_DAY_HEADING,
            "weekday" to hebrew("hours.weekday.1"), "day" to 2, "month" to hebrew("calendar.month.11"),
        )
        val summary = hebrew(K.APPOINTMENTS_BOOK_SUMMARY, "type" to "אימון", "trainer" to "Noa", "day" to day, "time" to "09:00")
        rule.onNodeWithText(summary).assertIsDisplayed()
        rule.onNodeWithTag("book-confirm").assertIsDisplayed()
        val b = rule.onNodeWithTag("book-dialog").getBoundsInRoot()
        assertTrue("centred: left ${b.left}, right ${b.right}", kotlin.math.abs((b.left - (400.dp - b.right)).value) < 1f)
        assertTrue("at most 480 dp wide", b.right - b.left <= 480.dp)
    }

    @Test fun `a taken time closes the window and shows the message on the page`() {
        val vm = screenVm()
        fake.on("POST", "/branches/b1/appointments", Answer.problem(409, "SLOT_UNAVAILABLE"))
        rule.setOmni { SelfBookingScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("time-$mon9")).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("time-$mon9").performClick()
        rule.onNodeWithTag("book-open").performClick()
        rule.onNodeWithTag("book-confirm").performClick()
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("book-error")).fetchSemanticsNodes().isNotEmpty() }
        assertTrue(rule.onAllNodes(hasTestTag("book-dialog")).fetchSemanticsNodes().isEmpty())
        assertTrue(rule.onAllNodes(hasTestTag("book-open")).fetchSemanticsNodes().isEmpty())
    }

    @Test fun `a recomposition after rotation keeps the chosen time and the key`() {
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(MemberFixtures.type())))
        fake.on("GET", "/branches/b1/providers", page(listOf(MemberFixtures.provider())))
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start(mon9), start(mon10)))))
        fake.on("POST", "/branches/b1/appointments", Answer.ok(MemberFixtures.appointment("a9")))
        var n = 0
        val vm = SelfBookingViewModel(fake.api, MemberFixtures.acting(fake), newKey = { "k${++n}" }, today = { MemberFixtures.today })
        val shown = mutableStateOf(true)
        rule.setOmni { if (shown.value) SelfBookingScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("time-$mon9")).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("time-$mon9").performClick()
        rule.onNodeWithTag("book-open").performClick()
        rule.onNodeWithTag("book-dialog").assertIsDisplayed()
        // A rotation (or a theme or language switch) disposes the composition and sets it again over the same model.
        shown.value = false
        rule.waitForIdle()
        shown.value = true
        rule.waitForIdle()
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("time-$mon9")).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("book-dialog").assertIsDisplayed()
        rule.onNodeWithTag("book-confirm").performClick()
        rule.waitUntil(5_000) { fake.requestsTo("POST", "/branches/b1/appointments").isNotEmpty() }
        val post = fake.requestsTo("POST", "/branches/b1/appointments").single()
        assertEquals("k1", post.headers["idempotency-key"])
        assertTrue(post.body, mon9 in post.body)
    }

    @Test fun `a rotation while the workouts are read keeps the chosen time and the key`() {
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(MemberFixtures.type())))
        fake.on("GET", "/branches/b1/providers", page(listOf(MemberFixtures.provider())))
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start(mon9), start(mon10)))))
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val reads = AtomicInteger()
        fake.on("GET", "/branches/b1/members/m1") {
            // The first workouts read is still out when the screen is disposed.
            if (reads.incrementAndGet() == 1) {
                entered.countDown()
                release.await(10, TimeUnit.SECONDS)
            }
            Answer.ok(MemberFixtures.member())
        }
        fake.on("POST", "/branches/b1/appointments", Answer.ok(MemberFixtures.appointment("a9")))
        var n = 0
        val vm = SelfBookingViewModel(fake.api, MemberFixtures.acting(fake), newKey = { "k${++n}" }, today = { MemberFixtures.today })
        val shown = mutableStateOf(true)
        rule.setOmni { if (shown.value) SelfBookingScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("time-$mon9")).fetchSemanticsNodes().isNotEmpty() }
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        rule.onNodeWithTag("time-$mon9").performClick()
        rule.onNodeWithTag("book-open").performClick()
        rule.onNodeWithTag("book-dialog").assertIsDisplayed()
        shown.value = false
        rule.waitForIdle()
        shown.value = true
        rule.waitForIdle()
        // The rotation happened while the read was out; release it now, since the fake serves one request at a time
        // and the booking would queue behind it.
        release.countDown()
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("book-dialog")).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("book-confirm").performClick()
        rule.waitUntil(5_000) { fake.requestsTo("POST", "/branches/b1/appointments").isNotEmpty() }
        assertEquals("k1", fake.requestsTo("POST", "/branches/b1/appointments").single().headers["idempotency-key"])
    }
}
