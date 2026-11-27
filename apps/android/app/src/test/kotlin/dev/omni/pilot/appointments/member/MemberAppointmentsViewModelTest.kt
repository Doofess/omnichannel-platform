package dev.omni.pilot.appointments.member

import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.member.MemberFixtures.query
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import java.time.LocalDate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MemberAppointmentsViewModelTest {
    private val fake = FakeApi()
    private val list = "/branches/b1/appointments"
    private val memberPath = "/branches/b1/members/m1"
    private fun vm() = MemberAppointmentsViewModel(fake.api, MemberFixtures.acting(fake))
    private fun appt(i: Int) = MemberFixtures.appointment("a$i")

    @Test fun `upcoming loads 50 and pages with the cursor`() = runBlocking {
        fake.on("GET", list, page((1..50).map { appt(it) }, "c1"), page((51..53).map { appt(it) }))
        fake.on("GET", memberPath, Answer.ok(MemberFixtures.member()))
        val vm = vm()
        vm.refresh()
        val first = fake.requestsTo("GET", list)[0]
        assertEquals(mapOf("view" to "upcoming", "limit" to "50"), query(first.query))
        assertEquals("member", first.headers["x-acting-role"])
        assertEquals(50, vm.state.value.list.items.size)
        assertTrue(vm.state.value.list.hasMore)
        vm.loadMore()
        assertEquals(53, vm.state.value.list.items.size)
        assertEquals("c1", query(fake.requestsTo("GET", list)[1].query)["cursor"])
        assertFalse(vm.state.value.list.hasMore)
        assertEquals(5, vm.state.value.member?.credit?.available)
        assertEquals("Noa", vm.state.value.member?.bookingTrainerName())
    }

    @Test fun `history switches the view`() = runBlocking {
        fake.on("GET", list, page(listOf(appt(1))), page(listOf(appt(2), appt(3))))
        fake.on("GET", memberPath, Answer.ok(MemberFixtures.member()))
        val vm = vm()
        vm.refresh()
        vm.setList("history")
        assertEquals("history", query(fake.requestsTo("GET", list)[1].query)["view"])
        assertEquals("history", vm.state.value.list.view)
        assertEquals(listOf("a2", "a3"), vm.state.value.list.items.map { it.id })
        // A refresh keeps the view that is on show.
        vm.refresh()
        assertEquals("history", query(fake.requestsTo("GET", list)[2].query)["view"])
    }

    @Test fun `a change event refreshes`() = runBlocking {
        fake.on("GET", list, page(listOf(appt(1))), page(listOf(appt(1), appt(2))))
        fake.on("GET", memberPath, Answer.ok(MemberFixtures.member()))
        val vm = vm()
        vm.refresh()
        val watching = launch(Dispatchers.Unconfined) { vm.watch() }
        AppointmentChanges.changed("a2")
        awaitUntil { vm.state.value.list.items.size == 2 }
        assertEquals(2, fake.requestsTo("GET", list).size)
        watching.cancel()
    }

    @Test fun `no trainer exposes the branch link only when it is https`() = runBlocking {
        val cases = listOf("https://wa.me/972501234567" to "https://wa.me/972501234567", "http://wa.me/1" to null, null to null)
        for ((url, expected) in cases) {
            val f = FakeApi()
            f.on("GET", list, page(emptyList()))
            f.on("GET", memberPath, Answer.ok(MemberFixtures.member(trainer = false)))
            f.on("GET", "/public/branches/b1", Answer.ok(MemberFixtures.branch(url)))
            val vm = MemberAppointmentsViewModel(f.api, MemberFixtures.acting(f))
            vm.refresh()
            assertNull(vm.state.value.member?.bookingTrainerName())
            assertEquals("link for $url", expected, vm.state.value.branchWhatsapp)
        }
    }

    @Test fun `a member with a trainer never asks for the branch page`() = runBlocking {
        fake.on("GET", list, page(emptyList()))
        fake.on("GET", memberPath, Answer.ok(MemberFixtures.member()))
        vm().refresh()
        assertTrue(fake.requestsTo("GET", "/public/branches/b1").isEmpty())
    }

    @Test fun `a long month is asked in two ranges and joined in time order`() = runBlocking {
        fake.on("GET", list) { r ->
            if (query(r.query)["from"]!!.startsWith("2027-09-30")) {
                page(listOf(MemberFixtures.appointment("early", "2027-10-02T07:00:00.000Z", "2027-10-02T08:00:00.000Z")))
            } else {
                page(listOf(MemberFixtures.appointment("late", "2027-10-20T07:00:00.000Z", "2027-10-20T08:00:00.000Z")))
            }
        }
        val vm = vm()
        vm.range(LocalDate.of(2027, 10, 1), LocalDate.of(2027, 10, 31))
        val calls = fake.requestsTo("GET", list).map { query(it.query) }
        assertEquals(2, calls.size)
        assertEquals(calls[0]["to"], calls[1]["from"])
        assertTrue(calls.all { it["view"] == "all" && it["status"] == "confirmed" })
        assertEquals(listOf("early", "late"), vm.state.value.range.map { it.id })
        assertTrue(vm.state.value.rangeLoaded)
    }
}
