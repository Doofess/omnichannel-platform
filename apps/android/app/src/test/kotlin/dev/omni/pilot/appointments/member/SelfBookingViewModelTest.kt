package dev.omni.pilot.appointments.member

import kotlinx.coroutines.launch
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

    @Test fun `after a 500 the same key goes again and the window stays open`() = runBlocking {
        program()
        fake.on("POST", book, Answer.problem(500, "INTERNAL"), Answer.ok(MemberFixtures.appointment("a9", mon9)))
        val vm = ready(vm())
        vm.confirm()
        assertEquals("INTERNAL", vm.state.value.error)
        assertTrue("the window stays open for the retry", vm.state.value.confirmOpen)
        assertEquals("no times are read again", 1, fake.requestsTo("GET", availability).size)
        vm.confirm()
        val keys = postKeys()
        assertEquals(2, keys.size)
        assertEquals(keys[0], keys[1])
        assertEquals("a9", vm.state.value.done?.id)
    }

    @Test fun `after OPERATION_IN_PROGRESS the same key goes again`() = runBlocking {
        program()
        fake.on("POST", book, Answer.problem(409, "OPERATION_IN_PROGRESS"), Answer.ok(MemberFixtures.appointment("a9", mon9)))
        val vm = ready(vm())
        vm.confirm()
        assertTrue(vm.state.value.confirmOpen)
        assertNotNull(vm.state.value.chosen)
        vm.confirm()
        val keys = postKeys()
        assertEquals(2, keys.size)
        assertEquals(keys[0], keys[1])
    }

    @Test fun `a refusal from the server makes the next try a new booking with a new key`() = runBlocking {
        program()
        fake.on("POST", book, Answer.problem(409, "MEMBER_OVERLAP"), Answer.ok(MemberFixtures.appointment("a9", mon9)))
        val vm = ready(vm())
        vm.confirm()
        assertTrue("an overlap shows inside the open window", vm.state.value.confirmOpen)
        vm.confirm()
        val keys = postKeys()
        assertEquals(2, keys.size)
        assertNotEquals(keys[0], keys[1])
    }

    @Test fun `a changed choice under a kept key is a new booking with a new key`() = runBlocking {
        program()
        fake.on("POST", book, Answer.problem(500, "INTERNAL"), Answer.ok(MemberFixtures.appointment("a9", mon10)))
        val vm = ready(vm())
        vm.confirm()
        vm.choose(vm.state.value.starts.getValue(LocalDate.of(2026, 11, 2)).last())
        vm.confirm()
        val keys = postKeys()
        assertNotEquals(keys[0], keys[1])
        assertTrue("""starts_at":"$mon10""" in fake.requestsTo("POST", book)[1].body)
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

    @Test fun `self-booking overlap keeps the window open with the message`() = runBlocking {
        program()
        fake.on("POST", book, Answer.problem(409, "MEMBER_SELF_BOOKING_OVERLAP"))
        val vm = ready(vm())
        vm.confirm()
        // Expo (SelfBooking.tsx:121-125) closes the sheet only for a time that is gone; the overlap shows inside it.
        val s = vm.state.value
        assertEquals("MEMBER_SELF_BOOKING_OVERLAP", s.error)
        assertTrue("the window stays", s.confirmOpen)
        assertNotNull("the time stays chosen", s.chosen)
        assertEquals(1, fake.requestsTo("POST", book).size)
        assertEquals("the times are not asked again", 1, fake.requestsTo("GET", availability).size)
    }

    // ---- fix round 1: retry from the chip

    @Test fun `tapping the picked type chip after a failed times read reads the times again`() = runBlocking {
        programTypes(MemberFixtures.type("t1"), MemberFixtures.type("t2"))
        fake.on("GET", availability, Answer.problem(500, "SERVER_ERROR"), Answer.ok(MemberFixtures.availability(listOf(start(mon9)))))
        val vm = vm()
        vm.load()
        vm.pickType("t2")
        assertEquals("t2", vm.state.value.type?.id)
        assertNotNull(vm.state.value.error)
        assertNull(vm.state.value.eligibility)
        vm.pickType("t2")
        assertNull(vm.state.value.error)
        assertEquals(listOf(mon9), vm.state.value.starts.values.flatten().map { it.starts_at })
        assertEquals(2, fake.requestsTo("GET", availability).size)
        // With the times on show the same chip is still a no-op.
        vm.pickType("t2")
        assertEquals(2, fake.requestsTo("GET", availability).size)
    }

    // ---- couples (plan 28b task 7)

    private fun programTypes(vararg types: String, member: String = MemberFixtures.member(credit = 3)) {
        program()
        fake.on("GET", "/branches/b1/appointment-types", page(types.toList()))
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(member))
    }

    private val linkedMember get() = MemberFixtures.member(credit = 3, partner = "Eli", couplesCredit = 4)

    @Test fun `two trainer-session types show a type step`() = runBlocking {
        programTypes(MemberFixtures.type("t1"), MemberFixtures.type("t2"), MemberFixtures.type("t9", "consultant_meeting"))
        val vm = vm()
        vm.load()
        val s = vm.state.value
        assertEquals(listOf("t1", "t2"), s.types.map { it.id })
        assertNull(s.type)
        assertTrue(s.loaded)
        assertFalse(s.noTrainer)
        assertTrue("no availability and no providers before a pick", fake.requestsTo("GET", availability).isEmpty())
        assertTrue(fake.requestsTo("GET", "/branches/b1/providers").isEmpty())
        vm.pickType("t2")
        assertEquals("t2", vm.state.value.type?.id)
        assertEquals("t2", query(fake.requestsTo("GET", "/branches/b1/providers").single().query)["appointment_type_id"])
        assertEquals("t2", query(fake.requestsTo("GET", availability).single().query)["appointment_type_id"])
        assertEquals(LocalDate.of(2026, 11, 2), vm.state.value.selectedDay)
    }

    @Test fun `a linked member is offered couples and sees both counts`() = runBlocking {
        programTypes(MemberFixtures.type("t1"), MemberFixtures.type("t3", "couples_session"), member = linkedMember)
        fake.on("POST", book, Answer.ok(MemberFixtures.appointment("a9", mon9)))
        val vm = vm()
        vm.load()
        assertEquals(listOf("t1", "t3"), vm.state.value.types.map { it.id })
        assertEquals(3, vm.state.value.workoutsLeft)
        assertEquals(4, vm.state.value.couplesLeft)
        assertTrue(fake.requestsTo("GET", availability).isEmpty())
        vm.pickType("t3")
        vm.choose(vm.state.value.starts.getValue(LocalDate.of(2026, 11, 2)).first())
        vm.openConfirm()
        vm.confirm()
        val body = fake.requestsTo("POST", book).single().body
        assertTrue(body, """"appointment_type_id":"t3"""" in body)
        assertFalse(body, "member_id" in body || "partner" in body)
    }

    @Test fun `an unlinked member is not offered couples`() = runBlocking {
        programTypes(MemberFixtures.type("t1"), MemberFixtures.type("t3", "couples_session"))
        val vm = vm()
        vm.load()
        val s = vm.state.value
        assertEquals(listOf("t1"), s.types.map { it.id })
        assertEquals("t1", s.type?.id)
        assertNull(s.couplesLeft)
        assertEquals("t1", query(fake.requestsTo("GET", availability).single().query)["appointment_type_id"])
    }

    @Test fun `a failed own-member read treats the member as unlinked and is read again`() = runBlocking {
        val f = FakeApi()
        f.on("GET", "/branches/b1/appointment-types", page(listOf(MemberFixtures.type("t1"), MemberFixtures.type("t3", "couples_session"))))
        f.on("GET", "/branches/b1/providers", page(listOf(MemberFixtures.provider())))
        f.on("GET", availability, Answer.ok(MemberFixtures.availability(listOf(start(mon9)))))
        f.on("GET", "/branches/b1/members/m1", Answer.problem(404, "NOT_FOUND"), Answer.ok(linkedMember))
        val vm = SelfBookingViewModel(f.api, MemberFixtures.acting(f), today = { MemberFixtures.today })
        vm.load()
        assertEquals(listOf("t1"), vm.state.value.types.map { it.id })
        assertNull(vm.state.value.workoutsLeft)
        vm.load()
        assertEquals(4, vm.state.value.couplesLeft)
        assertEquals(listOf("t1", "t3"), vm.state.value.types.map { it.id })
        // The member picked nothing meanwhile (t1 is on show); couples is reachable without reopening.
        assertEquals("t1", vm.state.value.type?.id)
        vm.pickType("t3")
        assertEquals("t3", vm.state.value.type?.id)
        assertEquals("t3", query(f.requestsTo("GET", availability).last().query)["appointment_type_id"])
    }

    @Test fun `PARTNER_OVERLAP and PARTNER_NO_CREDIT keep the window open with the message`() = runBlocking {
        for (code in listOf("PARTNER_OVERLAP", "PARTNER_NO_CREDIT")) {
            val f = FakeApi()
            f.on("GET", "/branches/b1/appointment-types", page(listOf(MemberFixtures.type("t1"), MemberFixtures.type("t3", "couples_session"))))
            f.on("GET", "/branches/b1/providers", page(listOf(MemberFixtures.provider())))
            f.on("GET", availability, Answer.ok(MemberFixtures.availability(listOf(start(mon9)))))
            f.on("GET", "/branches/b1/members/m1", Answer.ok(linkedMember))
            f.on("POST", book, Answer.problem(409, code))
            val vm = SelfBookingViewModel(f.api, MemberFixtures.acting(f), today = { MemberFixtures.today })
            vm.load()
            vm.pickType("t3")
            vm.choose(vm.state.value.starts.getValue(LocalDate.of(2026, 11, 2)).first())
            vm.openConfirm()
            vm.confirm()
            // Expo (SelfBooking.tsx:121-125) closes the sheet only for a time that is gone; a partner refusal shows inside it.
            assertEquals(code, vm.state.value.error)
            assertTrue(code, vm.state.value.confirmOpen)
            assertNotNull("the time stays chosen", vm.state.value.chosen)
            assertNull(code, vm.state.value.done)
            assertEquals("the times are not asked again after the refusal", 1, f.requestsTo("GET", availability).size)
            // A press again is a new booking with a key of its own.
            f.on("POST", book, Answer.ok(MemberFixtures.appointment("a9", mon9)))
            vm.confirm()
            assertEquals("a9", vm.state.value.done?.id)
            val keys = f.requestsTo("POST", book).map { it.headers["idempotency-key"] }
            assertNotEquals(keys[0], keys[1])
        }
    }

    @Test fun `self-booking reads only its own member`() = runBlocking {
        programTypes(MemberFixtures.type("t1"), MemberFixtures.type("t3", "couples_session"), member = linkedMember)
        val vm = vm()
        vm.load()
        vm.pickType("t3")
        assertTrue(fake.routes.toString(), fake.requests.all { it.method == "GET" })
        assertEquals(1, fake.requestsTo("GET", "/branches/b1/members/m1").size)
        for (r in fake.requests) {
            assertFalse("${r.path}?${r.query}", r.path.endsWith("/members") || "search" in r.path || "search" in r.query)
            assertFalse("${r.path}?${r.query}", "kind=consultant" in r.query)
        }
        assertEquals(
            mapOf("kind" to "trainer", "appointment_type_id" to "t3"),
            query(fake.requestsTo("GET", "/branches/b1/providers").single().query),
        )
    }

    @Test fun `quick taps on two types leave only the last type times`() = runBlocking {
        programTypes(MemberFixtures.type("t1"), MemberFixtures.type("t2"))
        val providers = "/branches/b1/providers"
        fake.on("GET", providers) { r ->
            if (query(r.query)["appointment_type_id"] == "t1") page(listOf(MemberFixtures.provider("s1", "Noa"))) else page(listOf(MemberFixtures.provider("s2", "Ron")))
        }
        fake.on("GET", availability) { r ->
            Answer.ok(MemberFixtures.availability(listOf(start(if (query(r.query)["appointment_type_id"] == "t1") mon9 else mon10))))
        }
        val vm = vm()
        vm.load()
        // The first tap trainer read is still out when the second tap comes and finishes.
        val hold = fake.hold("GET", providers)
        val first = async(Dispatchers.Default) { vm.pickType("t1") }
        awaitUntil { hold.isReached }
        fake.hold("GET", providers).release()
        vm.pickType("t2")
        hold.release()
        first.await()
        val s = vm.state.value
        assertEquals("t2", s.type?.id)
        assertEquals("s2", s.provider?.id)
        assertEquals(listOf(mon10), s.starts.values.flatten().map { it.starts_at })
        assertEquals(LocalDate.of(2026, 11, 2), s.selectedDay)
    }

    @Test fun `paging the strip selects the first day with times in that week and clears the chosen time`() = runBlocking {
        program(starts = listOf(start(mon9), start(mon10), start(nextMon9)))
        val vm = vm()
        vm.load()
        vm.choose(vm.state.value.starts.getValue(LocalDate.of(2026, 11, 2)).first())
        vm.nextWeek()
        var s = vm.state.value
        assertEquals(LocalDate.of(2026, 11, 9), s.selectedDay)
        assertNull("a time of the other week is not carried over", s.chosen)
        assertEquals(LocalDate.of(2026, 11, 9), s.shown)
        vm.prevWeek()
        s = vm.state.value
        assertEquals(LocalDate.of(2026, 11, 2), s.selectedDay)
        assertEquals(LocalDate.of(2026, 11, 2), s.shown)
    }

    @Test fun `paging to a week with no times leaves no day selected`() = runBlocking {
        program(starts = listOf(start(mon9)))
        val vm = vm()
        vm.load()
        assertEquals(LocalDate.of(2026, 11, 2), vm.state.value.selectedDay)
        vm.nextWeek()
        assertNull(vm.state.value.selectedDay)
        assertEquals(LocalDate.of(2026, 11, 9), vm.state.value.shown)
        // A tap on a day of that week still works.
        vm.selectDay(LocalDate.of(2026, 11, 10))
        assertEquals(LocalDate.of(2026, 11, 10), vm.state.value.selectedDay)
    }

    @Test fun `a booking that is out finishes when the scope that launched it is cancelled`() = runBlocking {
        program()
        fake.on("POST", book, Answer.ok(MemberFixtures.appointment("a9", mon9)))
        val vm = ready(vm())
        val hold = fake.hold("POST", book)
        val job = kotlinx.coroutines.CoroutineScope(Dispatchers.Default).launch { vm.confirm() }
        awaitUntil { hold.isReached }
        job.cancel()
        hold.release()
        awaitUntil { vm.state.value.done != null && !vm.state.value.busy }
        assertEquals("a9", vm.state.value.done?.id)
    }

    // ---- the type rule (D472, Task 5)

    private fun linked(credit: Int, couples: Int) = MemberFixtures.member(credit = credit, partner = "Eli", couplesCredit = couples)

    private fun twoTypes(member: String) = programTypes(MemberFixtures.type("t1"), MemberFixtures.type("t3", "couples_session"), member = member)

    @Test fun `linked member with zero couples opens on the session`() = runBlocking {
        twoTypes(linked(3, 0))
        val vm = vm()
        vm.load()
        val s = vm.state.value
        assertEquals("t1", s.type?.id)
        assertEquals(listOf("t1" to null, "t3" to dev.omni.pilot.appointments.TypeBlock.NO_COUPLES_WORKOUTS), s.typeOptions.map { it.type.id to it.block })
        assertEquals("t1", query(fake.requestsTo("GET", availability).single().query)["appointment_type_id"])
    }

    @Test fun `linked member with zero personal opens on couples`() = runBlocking {
        twoTypes(linked(0, 4))
        val vm = vm()
        vm.load()
        assertEquals("t3", vm.state.value.type?.id)
        assertEquals(dev.omni.pilot.appointments.TypeBlock.NO_WORKOUTS, vm.state.value.typeOptions.first().block)
        assertEquals("t3", query(fake.requestsTo("GET", availability).single().query)["appointment_type_id"])
    }

    @Test fun `linked member with both usable preselects nothing`() = runBlocking {
        twoTypes(linked(3, 4))
        val vm = vm()
        vm.load()
        assertNull(vm.state.value.type)
        assertTrue(vm.state.value.loaded)
        assertTrue(fake.requestsTo("GET", availability).isEmpty())
        assertTrue(fake.requestsTo("GET", "/branches/b1/providers").isEmpty())
    }

    @Test fun `linked member with nothing usable sees both disabled and NO_CREDIT`() = runBlocking {
        twoTypes(linked(0, 0))
        val vm = vm()
        vm.load()
        val s = vm.state.value
        assertNull(s.type)
        assertTrue(s.loaded)
        assertTrue(s.typeOptions.all { it.block != null })
        assertTrue(fake.requestsTo("GET", availability).isEmpty())
    }

    @Test fun `own record without a partner count never blocks couples`() = runBlocking {
        twoTypes(linked(0, 4)) // partner has no couples_available, as a member viewer gets it (D225)
        fake.on("GET", availability, Answer.ok(MemberFixtures.availability(emptyList(), false, listOf("PARTNER_NO_CREDIT"))))
        val vm = vm()
        vm.load()
        assertNull(vm.state.value.typeOptions.last().block)
        assertEquals("t3", vm.state.value.type?.id)
        assertEquals("PARTNER_NO_CREDIT", vm.state.value.eligibility?.reason_codes?.firstOrNull())
    }

    @Test fun `pickType ignores a blocked type`() = runBlocking {
        twoTypes(linked(3, 0))
        val vm = vm()
        vm.load()
        val reads = fake.requestsTo("GET", availability).size
        vm.pickType("t3")
        assertEquals("t1", vm.state.value.type?.id)
        assertEquals(reads, fake.requestsTo("GET", availability).size)
    }

    @Test fun `unlinked member is unchanged`() = runBlocking {
        programTypes(MemberFixtures.type("t1"), MemberFixtures.type("t3", "couples_session"), member = MemberFixtures.member(credit = 0))
        val vm = vm()
        vm.load()
        assertEquals("t1", vm.state.value.type?.id)
        assertTrue(vm.state.value.typeOptions.all { it.block == null })
    }

    @Test fun `a failed own read offers the session only`() = runBlocking {
        programTypes(MemberFixtures.type("t1"), MemberFixtures.type("t3", "couples_session"))
        fake.on("GET", "/branches/b1/members/m1", Answer.problem(404, "NOT_FOUND"))
        val vm = vm()
        vm.load()
        assertEquals(listOf("t1"), vm.state.value.types.map { it.id })
        assertEquals("t1", vm.state.value.type?.id)
    }
}
