package dev.omni.pilot.appointments.staff

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import org.robolectric.shadows.ShadowDialog
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertContentDescriptionContains
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasAnyChild
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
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
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import java.time.LocalDate
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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

    private fun chooseType(id: String) {
        rule.onNodeWithTag("book-type").performClick()
        rule.onNodeWithTag("book-type-$id").performClick()
    }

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
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meStaff(ActingRole.manager)),
            // The free-time tap passes the start as an ISO instant, without milliseconds.
            BookArgs(LocalDate.of(2026, 11, 2), "2026-11-02T07:30:00Z", "s2"),
            appScope(),
            today = { LocalDate.of(2026, 11, 1) }, debounceMs = 0,
        )
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("time-2026-11-02T07:30:00.000Z") }
        rule.onNodeWithTag("book-staff").assertContentDescriptionContains("Ron", substring = true)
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

    private fun manager(args: BookArgs = BookArgs(provider = "s1")): BookingViewModel =
        BookingViewModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meStaff(ActingRole.manager)), args, appScope(),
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
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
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
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("member-m1") }
        rule.onNodeWithTag("member-m1").performClick()
        rule.waitUntil(5_000) { exists("member-picked") && exists("time-$mon9") }
        rule.onNodeWithTag("time-$mon9").performClick()
        rule.onNodeWithTag("book-open").performClick()
        rule.waitUntil(5_000) { exists("book-dialog") }
        rule.onNodeWithTag("book-confirm").performClick()
        // The second read follows the refusal: the test thread drives the screen, so it waits by polling, not by blocking.
        rule.waitUntil(5_000) { entered.count == 0L }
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
        rule.setOmni { if (shown.value) BookingScreen(vm, onDone = {}, onTour = {}) }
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
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("member-m1") }
        rule.onNodeWithTag("member-m1").performClick()
        rule.waitUntil(5_000) { exists("member-picked") }
        // The name column keeps most of the row; the button no longer squeezes it to a letter per line.
        // (Robolectric measures text at about a pixel a letter, so the column, not the text, is measured.)
        val name = rule.onNodeWithTag("member-picked-name").getBoundsInRoot()
        val change = rule.onNodeWithTag("member-change").getBoundsInRoot()
        assertTrue("name column width ${name.width}", name.width > 150.dp)
        assertTrue("change width ${change.width}", change.width < 150.dp)
        rule.onNodeWithTag("member-change").assertContentDescriptionEquals(hebrew(K.APPOINTMENTS_MEMBER_CHANGE))
        assertFalse(rule.onNodeWithTag("member-change").fetchSemanticsNode().config.contains(androidx.compose.ui.semantics.SemanticsProperties.Text))
    }

    // ---- couples (plan 28b task 7)

    private fun serveCouples(vararg members: String) {
        fake.on("GET", "/branches/b1/providers", page(listOf(providerJson("s1", "trainer", "Noa"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(typeJson("t1", "trainer_session"), typeJson("t3", "couples_session"))))
        fake.on("GET", "/branches/b1/members", page(members.toList()))
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start(mon9)))))
    }

    private val linked get() = MemberFixtures.member(id = "m1", name = "Dana", partner = "Eli", couplesCredit = 2)
    private val unlinked get() = MemberFixtures.member(id = "m2", name = "Ron")

    @Test fun `unlinked members are disabled with the reason and a linked pick shows both names`() {
        serveCouples(unlinked, linked)
        val vm = manager()
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("member-m2") }
        val reason = hebrew(K.COUPLES_NOT_LINKED)
        assertTrue("a solo type has no couples reason", rule.onAllNodesWithText(reason).fetchSemanticsNodes().isEmpty())
        chooseType("t3")
        rule.waitUntil(5_000) { rule.onAllNodesWithText(reason).fetchSemanticsNodes().isNotEmpty() }
        assertTrue(rule.onAllNodesWithText(reason).fetchSemanticsNodes().size == 1)
        rule.onNodeWithTag("member-m2").assertIsNotEnabled()
        rule.onNodeWithTag("member-m2").performClick()
        assertTrue(!exists("member-picked"))
        rule.onNodeWithTag("member-m1").performClick()
        rule.waitUntil(5_000) { exists("member-picked") }
        rule.onNode(hasTestTag("member-picked-name") and hasAnyChild(hasText("Dana + Eli"))).assertExists()
    }

    @Test fun `manager couples entry shows the partner reason for a preset member`() {
        serveCouples()
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberFixtures.member(id = "m1", name = "Dana", partner = "Eli", couplesCredit = 2, partnerCouples = 0)))
        val vm = manager(BookArgs(provider = "s1", member = "m1"))
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("book-type") }
        rule.onNodeWithTag("book-type").performClick()
        rule.onNodeWithTag("book-type-t3").assertIsNotEnabled()
        assertTrue(rule.onAllNodesWithText(hebrew(K.BOOKING_PARTNER_NO_COUPLES)).fetchSemanticsNodes().isNotEmpty())
    }

    @Test fun `the couples count shows and the dropped line says not a couple`() {
        serveCouples(MemberFixtures.member(id = "m1", name = "Dana", partner = "Eli", couplesCredit = 2), unlinked)
        val vm = manager()
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("member-m2") }
        rule.onNodeWithTag("member-m2").performClick()
        rule.waitUntil(5_000) { exists("member-picked") && exists("book-sessions-left") }
        rule.onNodeWithTag("book-sessions-left").assertTextEquals(hebrew(K.APPOINTMENTS_WORKOUTS_LEFT, "n" to 5))
        chooseType("t3")
        rule.waitUntil(5_000) { exists("booking-member-dropped") }
        rule.onNodeWithTag("booking-member-dropped").assertTextEquals(hebrew(K.BOOKING_MEMBER_NOT_COUPLE, "name" to "Ron"))
        rule.onNodeWithTag("member-m1").performClick()
        rule.waitUntil(5_000) { exists("book-sessions-left") && exists("member-picked") }
        rule.onNodeWithTag("book-sessions-left").assertTextEquals(hebrew(K.MEMBER_COUPLES_LEFT, "n" to 2))
    }

    @Test fun `the confirm summary of a couples booking names both members`() {
        serveCouples(linked)
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start(mon9)))))
        val vm = manager()
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("member-m1") }
        chooseType("t3")
        rule.onNodeWithTag("member-m1").performClick()
        rule.waitUntil(5_000) { exists("member-picked") && exists("time-$mon9") }
        rule.onNodeWithTag("time-$mon9").performScrollTo().performClick()
        rule.onNodeWithTag("book-open").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("book-summary") }
        rule.onNodeWithTag("book-summary").assertTextContains("Dana + Eli", substring = true)
    }

    @Test fun `going back to the solo type restores the dropped member and removes the line`() {
        serveCouples(unlinked, linked)
        val vm = manager()
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("member-m2") }
        rule.onNodeWithTag("member-m2").performClick()
        rule.waitUntil(5_000) { exists("member-picked") }
        chooseType("t3")
        rule.waitUntil(5_000) { exists("booking-member-dropped") }
        chooseType("t1")
        rule.waitUntil(5_000) { exists("member-picked") }
        assertTrue(!exists("booking-member-dropped"))
        rule.onNode(hasTestTag("member-picked-name") and hasAnyChild(hasText("Ron"))).assertExists()
    }

    private fun serveCounselling(consultant: String?) {
        fake.on("GET", "/branches/b1/providers", page(listOf(providerJson("c1", "consultant", "Gal"), providerJson("c2", "consultant", "Dor"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(typeJson("t2", "consultant_meeting"))))
        val json = MemberFixtures.member().replace("\"assigned_consultant\":null", "\"assigned_consultant\":" + (consultant?.let { """{"staff_id":"$it","display_name":"Gal"}""" } ?: "null"))
        fake.on("GET", "/branches/b1/members", page(listOf(json)))
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start(mon9)))))
    }

    @Test fun `the banner shows for a member without a consultant and opens the window`() {
        serveCounselling(null)
        val vm = manager(BookArgs(provider = "c1"))
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("member-m1") }
        assertTrue(!exists("book-consultant-required"))
        rule.onNodeWithTag("member-m1").performClick()
        rule.waitUntil(5_000) { exists("book-consultant-required") }
        rule.onNodeWithTag("book-choose-consultant").performClick()
        rule.waitUntil(5_000) { exists("consultant-dialog") }
        // A first assignment is a choice, not a change (Expo always says "change", ConsultantSheet.tsx:83).
        val inDialog = hasAnyAncestor(hasTestTag("consultant-dialog"))
        assertTrue(rule.onAllNodes(hasText(hebrew(K.BOOKING_CHOOSE_CONSULTANT)) and inDialog).fetchSemanticsNodes().isNotEmpty())
        assertTrue(rule.onAllNodes(hasText(hebrew(K.CONSULTANT_ACTION)) and inDialog).fetchSemanticsNodes().isEmpty())
    }

    @Test fun `no banner when the member has a consultant`() {
        serveCounselling("c1")
        val vm = manager(BookArgs(provider = "c1"))
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("member-m1") }
        rule.onNodeWithTag("member-m1").performClick()
        rule.waitUntil(5_000) { exists("member-picked") }
        assertTrue(!exists("book-consultant-required"))
    }

    @Test fun `Back while the booking is out does not close the window`() {
        serveLists()
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start(mon9)))))
        fake.on("POST", "/branches/b1/appointments", Answer.problem(409, "SLOT_GONE"))
        val hold = fake.hold("POST", "/branches/b1/appointments")
        val vm = manager()
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("member-m1") }
        rule.onNodeWithTag("member-m1").performClick()
        rule.waitUntil(5_000) { exists("member-picked") && exists("time-$mon9") }
        rule.onNodeWithTag("time-$mon9").performClick()
        rule.onNodeWithTag("book-open").performClick()
        rule.waitUntil(5_000) { exists("book-dialog") }
        rule.onNodeWithTag("book-confirm").performClick()
        rule.waitUntil(5_000) { hold.isReached }
        @Suppress("DEPRECATION")
        rule.runOnUiThread { ShadowDialog.getLatestDialog().onBackPressed() }
        rule.waitForIdle()
        assertTrue("the window stays while the write is out", exists("book-dialog"))
        hold.release()
        rule.waitUntil(5_000) { !exists("book-dialog") }
    }

    // ---- type first, then staff (L17, D449, D450)

    private fun serveMixed() {
        fake.on("GET", "/branches/b1/providers", page(listOf(providerJson("s1", "trainer", "Noa"), providerJson("s2", "trainer", "Ron"), providerJson("c1", "consultant", "Gal"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(typeJson("t1", "trainer_session"), typeJson("t2", "consultant_meeting"))))
        fake.on("GET", "/branches/b1/members", page(listOf(MemberFixtures.member())))
        fake.on("GET", "/branches/b1/me/card", Answer.ok(StaffFixtures.cardOk))
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start(mon9)))))
    }

    private fun vmAs(role: ActingRole, me: dev.omni.pilot.api.model.Me, args: BookArgs = BookArgs()) =
        BookingViewModel(fake.api, ActingContext(fake.api, "b1", role, me), args, appScope(), today = { LocalDate.of(2026, 11, 1) }, debounceMs = 0)

    @Test fun `staff is disabled until a type is chosen`() {
        serveMixed()
        val vm = vmAs(ActingRole.manager, ToursFixtures.manager())
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("book-type") }
        rule.onNodeWithTag("book-staff").assertIsNotEnabled()
        chooseType("t1")
        rule.onNodeWithTag("book-staff").assertIsEnabled()
        rule.onNodeWithTag("book-staff").performClick()
        rule.onNodeWithTag("book-staff-s2").assertExists()
        assertTrue("only trainers give a trainer session", !exists("book-staff-c1"))
    }

    @Test fun `a trainer sees no staff field`() {
        serveMixed()
        val vm = vmAs(ActingRole.trainer, ToursFixtures.trainer("s1"))
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("member-m1") }
        assertTrue(!exists("book-staff"))
    }

    @Test fun `tour is listed for a receptionist and not for a consultant`() {
        serveMixed()
        val reception = vmAs(ActingRole.receptionist, ToursFixtures.receptionist("g1"))
        rule.setOmni { BookingScreen(reception, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("book-type") }
        rule.onNodeWithTag("book-type").performClick()
        rule.onNodeWithTag("book-type-tour").assertExists()
    }

    @Test fun `a consultant is not offered tour`() {
        serveMixed()
        val vm = vmAs(ActingRole.consultant, ToursFixtures.me(ActingRole.consultant, "c1"))
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("book-type") }
        rule.onNodeWithTag("book-type").performClick()
        rule.onNodeWithTag("book-type-t1").assertExists()
        assertTrue(!exists("book-type-tour"))
    }

    @Test fun `choosing tour calls onTour with the day`() {
        serveMixed()
        val tours = mutableListOf<LocalDate?>()
        val vm = vmAs(ActingRole.manager, ToursFixtures.manager(), BookArgs(day = LocalDate.of(2026, 11, 2)))
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = { tours += it }) }
        rule.waitUntil(5_000) { exists("book-type") }
        chooseType("tour")
        assertEquals(listOf(LocalDate.of(2026, 11, 2)), tours)
    }

    @Test fun `nothing below the dropdowns before both are chosen`() {
        serveMixed()
        val vm = vmAs(ActingRole.manager, ToursFixtures.manager(), BookArgs(day = LocalDate.of(2026, 11, 2)))
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("book-type") }
        assertTrue(!exists("member-m1") && !exists("week-header") && !exists("book-sessions-left"))
        chooseType("t1")
        assertTrue("one of the two is not enough", !exists("member-m1") && !exists("week-header"))
        rule.onNodeWithTag("book-staff").performClick()
        rule.onNodeWithTag("book-staff-s1").performClick()
        rule.waitUntil(5_000) { exists("member-m1") && exists("time-$mon9") }
    }

    // ---- the trainer books member first (D472)

    private fun serveTrainer(vararg members: String) {
        fake.on("GET", "/branches/b1/providers", page(listOf(providerJson("s1", "trainer", "Noa"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(typeJson("t1", "trainer_session"), typeJson("t3", "couples_session"))))
        fake.on("GET", "/branches/b1/members", page(members.toList()))
        fake.on("GET", "/branches/b1/me/card", Answer.ok(StaffFixtures.cardOk))
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start(mon9)))))
    }

    private fun trainerVm() = vmAs(ActingRole.trainer, ToursFixtures.trainer("s1"))

    @Test fun `trainer sees member search first and the hint when empty`() {
        serveTrainer()
        val vm = trainerVm()
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("member-none") }
        assertTrue("the member search comes before any type", exists("member-search") && !exists("book-type"))
        rule.onNodeWithTag("member-none").assertTextEquals(hebrew(K.APPOINTMENTS_NO_MEMBERS))
        rule.onNodeWithTag("member-hint").assertTextEquals(hebrew(K.BOOKING_ONLY_WITH_WORKOUTS))
    }

    @Test fun `an inactive trainee with workouts is listed greyed and cannot be picked`() {
        serveTrainer(MemberFixtures.member(bookable = false))
        val vm = trainerVm()
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("member-m1") }
        assertTrue(rule.onAllNodesWithText(hebrew(K.APPOINTMENTS_MEMBER_INACTIVE)).fetchSemanticsNodes().isNotEmpty())
        rule.onNodeWithTag("member-m1").assertIsNotEnabled()
        rule.onNodeWithTag("member-m1").performClick()
        rule.waitForIdle()
        assertTrue(!exists("member-picked"))
    }

    @Test fun `blocked type entry shows its reason`() {
        serveTrainer(MemberFixtures.member(partner = "Eli", couplesCredit = 0))
        val vm = trainerVm()
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("member-m1") }
        rule.onNodeWithTag("member-m1").performClick()
        rule.waitUntil(5_000) { exists("book-type") }
        rule.onNodeWithTag("book-type").performClick()
        rule.onNodeWithTag("book-type-t3").assertIsNotEnabled()
        assertTrue(rule.onAllNodesWithText(hebrew(K.MEMBER_COUPLES_LEFT, "n" to 0)).fetchSemanticsNodes().isNotEmpty())
    }

    @Test fun `partner blocked type entry shows the partner reason`() {
        serveTrainer(MemberFixtures.member(partner = "Eli", couplesCredit = 2, partnerCouples = 0))
        val vm = trainerVm()
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("member-m1") }
        rule.onNodeWithTag("member-m1").performClick()
        rule.waitUntil(5_000) { exists("book-type") }
        rule.onNodeWithTag("book-type").performClick()
        rule.onNodeWithTag("book-type-t3").assertIsNotEnabled()
        assertTrue(rule.onAllNodesWithText(hebrew(K.BOOKING_PARTNER_NO_COUPLES)).fetchSemanticsNodes().isNotEmpty())
    }

    @Test fun `no type step for an unlinked trainee`() {
        serveTrainer(MemberFixtures.member())
        val vm = trainerVm()
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("member-m1") }
        rule.onNodeWithTag("member-m1").performClick()
        rule.waitUntil(5_000) { exists("member-picked") && exists("time-$mon9") }
        assertTrue(!exists("book-type"))
    }

    @Test fun `the type, the staff member, the member and the time are starred, the search box is not`() {
        fake.on("GET", "/branches/b1/providers", page(listOf(providerJson("s1", "trainer", "Noa"), providerJson("s2", "trainer", "Ron"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(typeJson("t1", "trainer_session"))))
        fake.on("GET", "/branches/b1/members", page(emptyList()))
        fake.on("GET", "/branches/b1/availability", Answer.ok(MemberFixtures.availability(listOf(start("2026-11-02T07:30:00.000Z")))))
        val vm = BookingViewModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meStaff(ActingRole.manager)),
            BookArgs(LocalDate.of(2026, 11, 2), "2026-11-02T07:30:00Z", "s2"), appScope(), today = { LocalDate.of(2026, 11, 1) }, debounceMs = 0,
        )
        rule.setOmni { BookingScreen(vm, onDone = {}, onTour = {}) }
        rule.waitUntil(5_000) { exists("time-2026-11-02T07:30:00.000Z") }
        // The only type is already chosen, so that field always holds a value and has no star (D503).
        rule.onNodeWithTag("book-type", useUnmergedTree = true).assertNotStarred()
        rule.onNodeWithTag("book-staff", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("member-search", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("book-choose-time", useUnmergedTree = true).assertStarred()
    }
}
