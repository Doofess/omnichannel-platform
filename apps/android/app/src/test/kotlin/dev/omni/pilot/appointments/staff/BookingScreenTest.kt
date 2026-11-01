package dev.omni.pilot.appointments.staff

import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.width
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.member.MemberFixtures.start
import dev.omni.pilot.appointments.staff.StaffFixtures.providerJson
import dev.omni.pilot.appointments.staff.StaffFixtures.typeJson
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.setOmni
import java.time.LocalDate
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import org.junit.Assert.assertTrue
import androidx.compose.runtime.mutableStateOf
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class BookingScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    @Test fun `preset day, start and provider from the free-time tap are selected`() {
        fake.on("GET", "/branches/b1/providers", page(listOf(providerJson("s1", "trainer", "Noa"), providerJson("s2", "trainer", "Ron"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(typeJson("t1", "trainer_session"))))
        fake.on("GET", "/branches/b1/members", page(emptyList()))
        fake.on(
            "GET", "/branches/b1/availability",
            Answer.ok(
                MemberFixtures.availability(
                    listOf(start("2026-11-02T07:00:00.000Z"), start("2026-11-02T07:30:00.000Z"), start("2026-11-03T07:00:00.000Z")),
                ),
            ),
        )
        val vm = BookingViewModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.me),
            // The free-time tap passes the start as an ISO instant, without milliseconds.
            BookArgs(LocalDate.of(2026, 11, 2), "2026-11-02T07:30:00Z", "s2"),
            today = { LocalDate.of(2026, 11, 1) }, debounceMs = 0,
        )
        rule.setOmni { BookingScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("time-2026-11-02T07:30:00.000Z") }
        rule.onNodeWithTag("provider-s2").assertIsSelected()
        rule.onNodeWithTag("strip-day-2026-11-02").assertIsSelected()
        rule.onNodeWithTag("time-2026-11-02T07:30:00.000Z").assertIsSelected()
    }

    private val mon9 = "2026-11-02T07:00:00.000Z"
    private val mon9half = "2026-11-02T07:30:00.000Z"
    private val nextMon9 = "2026-11-09T07:00:00.000Z"

    private fun serveLists() {
        fake.on("GET", "/branches/b1/providers", page(listOf(providerJson("s1", "trainer", "Noa"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(typeJson("t1", "trainer_session"))))
        fake.on("GET", "/branches/b1/members", page(listOf(MemberFixtures.member())))
    }

    private fun manager(): BookingViewModel =
        BookingViewModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.me), BookArgs(),
            today = { LocalDate.of(2026, 11, 1) }, debounceMs = 0,
        )

    @Test fun `paging the week shows the times`() {
        serveLists()
        val calls = AtomicInteger()
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        fake.on("GET", "/branches/b1/availability") {
            if (calls.incrementAndGet() == 1) {
                Answer.ok(MemberFixtures.availability(listOf(start(mon9))))
            } else {
                // The next week's answer is late: the strip has already left the screen by then.
                entered.countDown()
                release.await(10, TimeUnit.SECONDS)
                Answer.ok(MemberFixtures.availability(listOf(start(nextMon9))))
            }
        }
        val vm = manager()
        rule.setOmni { BookingScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("time-$mon9") }
        rule.onNodeWithTag("week-header-next").performClick()
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        rule.waitForIdle()
        release.countDown()
        rule.waitUntil(5_000) { exists("time-$nextMon9") }
    }

    @Test fun `slot gone reloads the times and clears the chip`() {
        serveLists()
        val calls = AtomicInteger()
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        fake.on("GET", "/branches/b1/availability") {
            // The load and the member pick answer at once; the read after the refusal is late.
            if (calls.incrementAndGet() <= 2) {
                Answer.ok(MemberFixtures.availability(listOf(start(mon9), start(mon9half))))
            } else {
                entered.countDown()
                release.await(10, TimeUnit.SECONDS)
                Answer.ok(MemberFixtures.availability(listOf(start(mon9half))))
            }
        }
        fake.on("POST", "/branches/b1/appointments", Answer.problem(409, "SLOT_GONE"))
        val vm = manager()
        rule.setOmni { BookingScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("member-m1") }
        rule.onNodeWithTag("member-m1").performClick()
        rule.waitUntil(5_000) { exists("member-picked") && exists("time-$mon9") }
        rule.onNodeWithTag("time-$mon9").performClick()
        rule.onNodeWithTag("book-open").performClick()
        rule.waitUntil(5_000) { exists("book-dialog") }
        rule.onNodeWithTag("book-confirm").performClick()
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        rule.waitForIdle()
        release.countDown()
        // The taken time is gone from the chips, the other stays, and nothing is chosen.
        rule.waitUntil(5_000) { !exists("time-$mon9") && exists("time-$mon9half") }
        assertTrue(!exists("book-open"))
        assertTrue(!exists("book-dialog"))
    }

    @Test fun `a rotation while paging the week reads the times again`() {
        serveLists()
        val calls = AtomicInteger()
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        fake.on("GET", "/branches/b1/availability") {
            when (calls.incrementAndGet()) {
                1 -> Answer.ok(MemberFixtures.availability(listOf(start(mon9))))
                2 -> {
                    // The next week's read is still out when the screen is disposed.
                    entered.countDown()
                    release.await(10, TimeUnit.SECONDS)
                    Answer.ok(MemberFixtures.availability(listOf(start(nextMon9))))
                }
                else -> Answer.ok(MemberFixtures.availability(listOf(start(nextMon9))))
            }
        }
        val vm = manager()
        val shown = mutableStateOf(true)
        rule.setOmni { if (shown.value) BookingScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("time-$mon9") }
        rule.onNodeWithTag("week-header-next").performClick()
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        // A rotation disposes the composition (cancelling the read) and sets it again over the same model.
        shown.value = false
        rule.waitForIdle()
        shown.value = true
        rule.waitForIdle()
        // The cut-off read is answered now (to nobody); the fake serves one request at a time.
        release.countDown()
        rule.waitUntil(5_000) { exists("time-$nextMon9") }
    }

    @Test fun `the picked member's name keeps the row beside the change button`() {
        serveLists()
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start(mon9)))))
        val vm = manager()
        rule.setOmni { BookingScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("member-m1") }
        rule.onNodeWithTag("member-m1").performClick()
        rule.waitUntil(5_000) { exists("member-picked") }
        // The name column keeps most of the row; the button no longer squeezes it to a letter per line.
        // (Robolectric measures text at about a pixel a letter, so the column, not the text, is measured.)
        val name = rule.onNodeWithTag("member-picked-name").getBoundsInRoot()
        val change = rule.onNodeWithTag("member-change").getBoundsInRoot()
        assertTrue("name column width ${name.width}", name.width > 150.dp)
        assertTrue("change width ${change.width}", change.width < 150.dp)
    }
}
