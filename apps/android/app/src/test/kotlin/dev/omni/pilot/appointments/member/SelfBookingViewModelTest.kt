package dev.omni.pilot.appointments.member

import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.member.MemberFixtures.query
import dev.omni.pilot.appointments.member.MemberFixtures.start
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import java.time.LocalDate
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SelfBookingViewModelTest {
    private val fake = FakeApi()
    private val availability = "/branches/b1/availability"
    private val book = "/branches/b1/appointments"

    // 09:00 and 10:00 on Monday 2 November (UTC+2), and 09:00 on Monday 9 November.
    private val mon9 = "2026-11-02T07:00:00.000Z"
    private val mon10 = "2026-11-02T08:00:00.000Z"
    private val nextMon9 = "2026-11-09T07:00:00.000Z"

    private fun program(starts: List<String> = listOf(start(mon9), start(mon10)), bookable: Boolean = true, reasons: List<String> = emptyList()) {
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(MemberFixtures.type())))
        fake.on("GET", "/branches/b1/providers", page(listOf(MemberFixtures.provider())))
        fake.on("GET", availability, Answer.ok(MemberFixtures.availability(starts, bookable, reasons)))
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberFixtures.member(credit = 3)))
    }

    private fun vm(keys: Iterator<String> = generateSequence(1) { it + 1 }.map { "key-$it" }.iterator()) =
        SelfBookingViewModel(fake.api, MemberFixtures.acting(fake), newKey = { keys.next() }, today = { MemberFixtures.today })

    /** A loaded view model with the 09:00 time chosen and the confirm window open. */
    private suspend fun ready(vm: SelfBookingViewModel): SelfBookingViewModel {
        vm.load()
        vm.choose(vm.state.value.starts.getValue(LocalDate.of(2026, 11, 2)).first())
        vm.openConfirm()
        return vm
    }

    private fun postKeys() = fake.requestsTo("POST", book).map { it.headers["idempotency-key"] }

    @Test fun `asks availability for 14 days without member_id`() = runBlocking {
        program()
        vm().load()
        val q = query(fake.requestsTo("GET", availability).single().query)
        assertEquals("s1", q["provider_staff_id"])
        assertEquals("t1", q["appointment_type_id"])
        assertEquals("2026-10-31T22:00:00Z", q["from"])
        assertEquals("2026-11-14T22:00:00Z", q["to"])
        assertFalse(q.containsKey("member_id"))
        val providers = query(fake.requestsTo("GET", "/branches/b1/providers").single().query)
        assertEquals(mapOf("kind" to "trainer", "appointment_type_id" to "t1"), providers)
    }

    @Test fun `opens on the first day with a start`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        val s = vm.state.value
        assertEquals(14, s.days.size)
        assertEquals(LocalDate.of(2026, 11, 2), s.selectedDay)
        assertFalse(s.jumped)
        assertEquals(3, s.workoutsLeft)
        assertEquals(listOf(mon9, mon10), s.starts.getValue(LocalDate.of(2026, 11, 2)).map { it.starts_at })
    }

    @Test fun `a first time in a later week jumps there and says so`() = runBlocking {
        program(starts = listOf(start(nextMon9)))
        val vm = vm()
        vm.load()
        val s = vm.state.value
        assertEquals(LocalDate.of(2026, 11, 9), s.selectedDay)
        assertEquals(LocalDate.of(2026, 11, 9), s.shown)
        assertTrue(s.jumped)
        assertTrue(s.canPrev)
        assertFalse(s.canNext)
    }

    @Test fun `not bookable shows the first reason and no times`() = runBlocking {
        program(bookable = false, reasons = listOf("NO_CREDIT", "MEMBERSHIP_EXPIRED"))
        val vm = vm()
        vm.load()
        val s = vm.state.value
        assertEquals(false, s.eligibility?.bookable)
        assertEquals("NO_CREDIT", s.eligibility?.reason_codes?.firstOrNull())
        assertTrue(s.starts.isEmpty())
        assertNull(s.selectedDay)
    }

    @Test fun `no trainer for the member says so`() = runBlocking {
        program()
        fake.on("GET", "/branches/b1/providers", page(emptyList()))
        val vm = vm()
        vm.load()
        assertTrue(vm.state.value.noTrainer)
        assertTrue(fake.requestsTo("GET", availability).isEmpty())
    }

    @Test fun `confirm books with provider, type and start`() = runBlocking {
        program()
        fake.on("POST", book, Answer.ok(MemberFixtures.appointment("a9", mon9)))
        val vm = ready(vm())
        assertTrue(vm.state.value.confirmOpen)
        vm.confirm()
        val body = fake.requestsTo("POST", book).single().body
        assertTrue(body, """"provider_staff_id":"s1"""" in body && """"appointment_type_id":"t1"""" in body && """"starts_at":"$mon9"""" in body)
        assertFalse("a member never sends member_id", "member_id" in body)
        assertEquals("a9", vm.state.value.done?.id)
        assertFalse(vm.state.value.confirmOpen)
        assertFalse(vm.state.value.busy)
    }

    @Test fun `a retried booking reuses its key`() = runBlocking {
        program()
        fake.on("POST", book, Answer.NetworkFailure, Answer.ok(MemberFixtures.appointment("a9", mon9)))
        val vm = ready(vm())
        vm.confirm()
        assertEquals("common.networkError", vm.state.value.error)
        assertTrue("the window stays open for the retry", vm.state.value.confirmOpen)
        assertNull(vm.state.value.done)
        vm.confirm()
        val keys = postKeys()
        assertEquals(2, keys.size)
        assertNotNull(keys[0])
        assertEquals(keys[0], keys[1])
        assertEquals("a9", vm.state.value.done?.id)
    }

    @Test fun `an answer from the server makes the next try a new booking with a new key`() = runBlocking {
        program()
        fake.on("POST", book, Answer.problem(500, "INTERNAL"), Answer.ok(MemberFixtures.appointment("a9", mon9)))
        val vm = ready(vm())
        vm.confirm()
        vm.confirm()
        val keys = postKeys()
        assertEquals(2, keys.size)
        assertNotEquals(keys[0], keys[1])
    }

    @Test fun `a changed choice is a new booking with a new key`() = runBlocking {
        program()
        fake.on("POST", book, Answer.NetworkFailure, Answer.ok(MemberFixtures.appointment("a9", mon10)))
        val vm = ready(vm())
        vm.confirm()
        vm.dismissConfirm()
        vm.choose(vm.state.value.starts.getValue(LocalDate.of(2026, 11, 2)).last())
        vm.openConfirm()
        vm.confirm()
        val keys = postKeys()
        assertNotEquals(keys[0], keys[1])
        assertTrue("""starts_at":"$mon10""" in fake.requestsTo("POST", book)[1].body)
    }

    @Test fun `a double tap books once`() = runBlocking {
        program()
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        fake.on("POST", book) {
            entered.countDown()
            release.await(10, TimeUnit.SECONDS)
            Answer.ok(MemberFixtures.appointment("a9", mon9))
        }
        val vm = ready(vm())
        val first = async(Dispatchers.Default) { vm.confirm() }
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        vm.confirm()
        release.countDown()
        first.await()
        assertEquals(1, fake.requestsTo("POST", book).size)
        assertEquals("a9", vm.state.value.done?.id)
    }

    @Test fun `a taken time clears the choice and reloads`() = runBlocking {
        program()
        fake.on("POST", book, Answer.problem(409, "SLOT_UNAVAILABLE"))
        val vm = ready(vm())
        vm.confirm()
        val s = vm.state.value
        assertNull(s.chosen)
        assertFalse(s.confirmOpen)
        assertEquals("SLOT_UNAVAILABLE", s.error)
        assertEquals("the times are asked again", 2, fake.requestsTo("GET", availability).size)
        assertNull(s.done)
        assertEquals(1, fake.requestsTo("POST", book).size)
        // A fresh booking of another time starts with a key of its own.
        fake.on("POST", book, Answer.ok(MemberFixtures.appointment("a9", mon10)))
        vm.choose(vm.state.value.starts.getValue(LocalDate.of(2026, 11, 2)).last())
        vm.openConfirm()
        vm.confirm()
        val keys = postKeys()
        assertEquals(2, keys.size)
        assertNotEquals(keys[0], keys[1])
    }

    @Test fun `outside availability and provider unavailable are treated as a taken time`() = runBlocking {
        for (code in listOf("OUTSIDE_AVAILABILITY", "PROVIDER_UNAVAILABLE")) {
            val f = FakeApi()
            f.on("GET", "/branches/b1/appointment-types", page(listOf(MemberFixtures.type())))
            f.on("GET", "/branches/b1/providers", page(listOf(MemberFixtures.provider())))
            f.on("GET", availability, Answer.ok(MemberFixtures.availability(listOf(start(mon9)))))
            f.on("POST", book, Answer.problem(409, code))
            val vm = SelfBookingViewModel(f.api, MemberFixtures.acting(f), today = { MemberFixtures.today })
            vm.load()
            vm.choose(vm.state.value.starts.values.first().first())
            vm.openConfirm()
            vm.confirm()
            assertNull(code, vm.state.value.chosen)
            assertEquals(code, vm.state.value.error)
            assertEquals(2, f.requestsTo("GET", availability).size)
        }
    }

    @Test fun `self-booking overlap shows the message`() = runBlocking {
        program()
        fake.on("POST", book, Answer.problem(409, "MEMBER_SELF_BOOKING_OVERLAP"))
        val vm = ready(vm())
        vm.confirm()
        val s = vm.state.value
        assertEquals("MEMBER_SELF_BOOKING_OVERLAP", s.error)
        assertFalse("no retry is offered", s.confirmOpen)
        assertNull(s.chosen)
        assertEquals(1, fake.requestsTo("POST", book).size)
        assertEquals("the times are not asked again", 1, fake.requestsTo("GET", availability).size)
    }
}
