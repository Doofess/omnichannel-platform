package dev.omni.pilot.appointments.member

import org.robolectric.shadows.ShadowDialog
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertIsNotEnabled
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
import androidx.compose.ui.test.assertTextEquals
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.Strings
import kotlinx.coroutines.runBlocking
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

    @Test fun `a trainer who takes no bookings shows the note with the name, and no times`() {
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(MemberFixtures.type())))
        fake.on("GET", "/branches/b1/providers", page(listOf(MemberFixtures.provider(takingBookings = false))))
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(emptyList(), bookable = false, reasons = listOf("PROVIDER_ACCESS_OFF"))))
        val vm = SelfBookingViewModel(fake.api, MemberFixtures.acting(fake), today = { MemberFixtures.today })
        rule.setOmni { SelfBookingScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("book-trainer-unavailable")).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("book-trainer-unavailable").assertTextEquals(hebrew(K.BOOKING_TRAINER_UNAVAILABLE, "name" to "Noa"))
        assertTrue(rule.onAllNodes(hasTestTag("week-header")).fetchSemanticsNodes().isEmpty())
        assertTrue(rule.onAllNodes(hasTestTag("book-ineligible") or hasTestTag("book-no-times") or hasTestTag("book-open")).fetchSemanticsNodes().isEmpty())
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

    // ---- couples (plan 28b task 7)

    private fun couplesVm(member: String): SelfBookingViewModel {
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(MemberFixtures.type("t1"), MemberFixtures.type("t3", "couples_session"))))
        fake.on("GET", "/branches/b1/providers", page(listOf(MemberFixtures.provider())))
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start(mon9), start(mon10)))))
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(member))
        return SelfBookingViewModel(fake.api, MemberFixtures.acting(fake), today = { MemberFixtures.today })
    }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    @Test fun `a linked member is offered couples and sees both counts`() {
        val vm = couplesVm(MemberFixtures.member(credit = 3, partner = "Eli", couplesCredit = 4))
        rule.setOmni { SelfBookingScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("type-step") && exists("self-booking-couples") }
        rule.onNodeWithTag("self-booking-workouts").assertTextEquals(hebrew(K.APPOINTMENTS_WORKOUTS_LEFT, "n" to 3))
        rule.onNodeWithTag("self-booking-couples").assertTextEquals(hebrew(K.MEMBER_COUPLES_LEFT, "n" to 4))
        assertTrue(!exists("week-header"))
        rule.onNodeWithTag("type-t3").performClick()
        rule.waitUntil(5_000) { exists("time-$mon9") }
        // Expo has no way back to the type step; here the choice stays above the times, with the picked type selected.
        assertTrue("the type choice stays on show", exists("type-step"))
        rule.onNodeWithTag("type-t3").assertIsSelected()
        rule.onNodeWithTag("type-t1").performClick()
        rule.waitUntil(5_000) { fake.requestsTo("GET", "/branches/b1/availability").last().query.contains("appointment_type_id=t1") }
        rule.onNodeWithTag("type-t1").assertIsSelected()
    }

    @Test fun `the type step appears when a failed own-member read is made good by a reload`() {
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(MemberFixtures.type("t1"), MemberFixtures.type("t3", "couples_session"))))
        fake.on("GET", "/branches/b1/providers", page(listOf(MemberFixtures.provider())))
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start(mon9), start(mon10)))))
        fake.on(
            "GET", "/branches/b1/members/m1",
            Answer.problem(404, "NOT_FOUND"), Answer.ok(MemberFixtures.member(credit = 3, partner = "Eli", couplesCredit = 4)),
        )
        val vm = SelfBookingViewModel(fake.api, MemberFixtures.acting(fake), today = { MemberFixtures.today })
        runBlocking { vm.load() }
        assertTrue("the first load took the member as unlinked and put the times on show", vm.state.value.type != null)
        // The screen loads again (it is set again after a rotation): the read now succeeds.
        rule.setOmni { SelfBookingScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("type-step") && exists("type-t3") }
        rule.onNodeWithTag("type-t3").performClick()
        rule.waitUntil(5_000) { fake.requestsTo("GET", "/branches/b1/availability").last().query.contains("appointment_type_id=t3") }
    }

    @Test fun `every option blocked by expired packages shows PACKAGE_EXPIRED`() {
        val vm = couplesVm(MemberFixtures.member(credit = 0, partner = "Eli", couplesCredit = 0, expiredUnused = 3))
        rule.setOmni { SelfBookingScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("book-ineligible") }
        rule.onNodeWithTag("book-ineligible").assertTextEquals(Strings.errorMessage("PACKAGE_EXPIRED", StringContext(Lang.he, Form.slash))!!)
    }

    @Test fun `an unlinked member sees no type step and no couples line`() {
        val vm = couplesVm(MemberFixtures.member(credit = 3))
        rule.setOmni { SelfBookingScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("time-$mon9") }
        assertTrue(!exists("type-step"))
        assertTrue(!exists("type-t3"))
        assertTrue(!exists("self-booking-couples"))
    }

    private fun partnerErrorShows(code: String) {
        val vm = couplesVm(MemberFixtures.member(credit = 3, partner = "Eli", couplesCredit = 4))
        fake.on("POST", "/branches/b1/appointments", Answer.problem(409, code))
        rule.setOmni { SelfBookingScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("type-t3") }
        rule.onNodeWithTag("type-t3").performClick()
        rule.waitUntil(5_000) { exists("time-$mon9") }
        rule.onNodeWithTag("time-$mon9").performClick()
        rule.onNodeWithTag("book-open").performClick()
        rule.onNodeWithTag("book-confirm").performClick()
        rule.waitUntil(5_000) { exists("book-dialog-error") }
        rule.onNodeWithTag("book-dialog-error").assertTextEquals(Strings.errorMessage(code, StringContext(Lang.he, Form.slash))!!)
        assertTrue("the window stays for another try", exists("book-dialog"))
        assertTrue(!exists("book-error"))
    }

    @Test fun `PARTNER_OVERLAP shows its copy`() = partnerErrorShows("PARTNER_OVERLAP")

    @Test fun `PARTNER_NO_CREDIT shows its copy`() = partnerErrorShows("PARTNER_NO_CREDIT")

    @Test fun `MEMBER_SELF_BOOKING_OVERLAP shows its copy`() = partnerErrorShows("MEMBER_SELF_BOOKING_OVERLAP")

    @Test fun `a week with no times says so under the strip`() {
        val vm = screenVm()
        rule.setOmni { SelfBookingScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("time-$mon9") }
        assertTrue(!exists("week-no-times"))
        rule.runOnIdle { vm.nextWeek() }
        rule.waitUntil(5_000) { exists("week-no-times") }
        rule.onNodeWithTag("week-no-times").assertTextEquals(hebrew(K.APPOINTMENTS_NO_TIMES))
        assertTrue(!exists("time-$mon9"))
        rule.runOnIdle { vm.prevWeek() }
        rule.waitUntil(5_000) { exists("time-$mon9") }
        assertTrue(!exists("week-no-times"))
    }

    @Test fun `Back while the booking is out does not close the window`() {
        val vm = screenVm()
        fake.on("POST", "/branches/b1/appointments", Answer.problem(409, "SLOT_UNAVAILABLE"))
        val hold = fake.hold("POST", "/branches/b1/appointments")
        rule.setOmni { SelfBookingScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("time-$mon9")).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("time-$mon9").performClick()
        rule.onNodeWithTag("book-open").performClick()
        rule.onNodeWithTag("book-confirm").performClick()
        rule.waitUntil(5_000) { hold.isReached }
        @Suppress("DEPRECATION")
        rule.runOnUiThread { ShadowDialog.getLatestDialog().onBackPressed() }
        rule.waitForIdle()
        assertTrue("the window stays while the write is out", rule.onAllNodes(hasTestTag("book-dialog")).fetchSemanticsNodes().isNotEmpty())
        hold.release()
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("book-dialog")).fetchSemanticsNodes().isEmpty() }
    }

    @Test fun `blocked segment is disabled`() {
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(MemberFixtures.type("t1"), MemberFixtures.type("t3", "couples_session"))))
        fake.on("GET", "/branches/b1/providers", page(listOf(MemberFixtures.provider())))
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start(mon9)))))
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberFixtures.member(credit = 3, partner = "Eli", couplesCredit = 0)))
        val vm = SelfBookingViewModel(fake.api, MemberFixtures.acting(fake), today = { MemberFixtures.today })
        rule.setOmni { SelfBookingScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("type-t3")).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("type-t3").assertIsNotEnabled()
    }
}
