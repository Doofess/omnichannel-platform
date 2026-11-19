package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.member.MemberFixtures.query
import dev.omni.pilot.appointments.staff.StaffFixtures
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MembersViewModelTest {
    private val fake = FakeApi()
    private val members = "/branches/b1/members"

    private fun meWithStaff(role: ActingRole) =
        MemberFixtures.meFor(role).let { m -> m.copy(branches = m.branches.map { it.copy(staff_id = "s1") }) }

    private fun vm(role: ActingRole, debounceMs: Long = 0, withStaffId: Boolean = true) =
        MembersViewModel(fake.api, ActingContext(fake.api, "b1", role, if (withStaffId) meWithStaff(role) else MemberFixtures.meFor(role)), appScope(), debounceMs)

    private fun asked() = fake.requestsTo("GET", members).map { query(it.query) }

    @Test fun `a trainer starts on their own trainees without reading the card`() = runBlocking {
        fake.on("GET", "/branches/b1/me/card", Answer.ok(StaffFixtures.cardOk))
        fake.on("GET", members, page(listOf(MemberFixtures.member())))
        val v = vm(ActingRole.trainer)
        v.load()
        assertEquals("s1", asked().single()["assigned_trainer_id"])
        assertEquals(1, v.state.value.results.size)
        assertTrue(fake.requestsTo("GET", "/branches/b1/me/card").isEmpty())
    }

    @Test fun `all members drops the trainer filter`() = runBlocking {
        fake.on("GET", "/branches/b1/me/card", Answer.ok(StaffFixtures.cardOk))
        fake.on("GET", members, page(listOf(MemberFixtures.member())))
        val v = vm(ActingRole.trainer)
        v.load()
        v.setAll(true)
        assertNull(asked().last()["assigned_trainer_id"])
    }

    @Test fun `a trainer with no card sees no list`() = runBlocking {
        fake.on("GET", "/branches/b1/me/card", Answer.problem(404, "NOT_FOUND"))
        val v = vm(ActingRole.trainer, withStaffId = false)
        v.load()
        assertTrue(!v.state.value.listed)
        assertTrue(asked().isEmpty())
    }

    @Test fun `a receptionist searches everyone`() = runBlocking {
        fake.on("GET", members, page(listOf(MemberFixtures.member())))
        val v = vm(ActingRole.receptionist)
        v.load()
        assertNull(asked().single()["assigned_trainer_id"])
        assertTrue(fake.requestsTo("GET", "/branches/b1/me/card").isEmpty())
    }

    @Test fun `typing waits 300 ms of test time and sends only the last search`() = runTest {
        fake.on("GET", members, page(emptyList()))
        val v = vm(ActingRole.manager, debounceMs = 300)
        val first = launch { v.search("d") }
        runCurrent()
        advanceTimeBy(200)
        // A newer key before the pause is over supersedes the first call, and restarts the pause.
        val second = launch { v.search("da") }
        runCurrent()
        advanceTimeBy(299)
        runCurrent()
        assertTrue("nothing is sent before the pause ends", asked().isEmpty())
        advanceTimeBy(1)
        runCurrent()
        first.join()
        second.join()
        assertEquals("da", asked().single()["search"])
        assertEquals(500L, currentTime)
    }

    @Test fun `the inactive filter sends active=false with the search text, and off sends no active`() = runBlocking {
        fake.on("GET", members, page(emptyList()))
        val v = vm(ActingRole.manager)
        v.load()
        assertNull("off by default", asked().last()["active"])
        v.search("da")
        v.setInactiveOnly(true)
        assertTrue(v.state.value.inactiveOnly)
        assertEquals("false", asked().last()["active"])
        assertEquals("da", asked().last()["search"])
        v.setInactiveOnly(false)
        assertNull(asked().last()["active"])
        assertEquals("da", asked().last()["search"])
    }

    @Test fun `the filter is offered to the roles holding members activity only`() {
        assertTrue(vm(ActingRole.manager).mayFilterInactive)
        assertTrue(!vm(ActingRole.receptionist).mayFilterInactive)
        assertTrue(!vm(ActingRole.fitness_manager).mayFilterInactive)
        assertTrue(!vm(ActingRole.trainer).mayFilterInactive)
    }

    @Test fun `openRegister makes a model, closeRegister drops it`() {
        val v = vm(ActingRole.manager)
        assertNull(v.register.value)
        v.openRegister { "reason" }
        val first = v.register.value
        assertTrue(first != null && first.mayActivate)
        v.openRegister { "again" }
        assertTrue("an open window is kept", v.register.value === first)
        v.closeRegister()
        assertNull(v.register.value)
        val r = vm(ActingRole.receptionist)
        r.openRegister { "reason" }
        assertTrue(!r.register.value!!.mayActivate)
    }

    @Test fun `a member change refreshes the list`() = runBlocking {
        fake.on("GET", members, page(emptyList()))
        val v = vm(ActingRole.manager)
        v.load()
        val before = MemberChanges.subscribers.value
        val job = launch(Dispatchers.Default) { v.watch() }
        try {
            withTimeout(5_000) {
                // The event has no replay: send it only once the collector has subscribed.
                MemberChanges.subscribers.first { it > before }
                MemberChanges.changed("m1")
                while (asked().size < 2) delay(10)
            }
        } finally {
            job.cancel()
        }
        assertEquals(2, asked().size)
    }

    @Test fun `has_more keeps the cursor and loadMore appends the next page with it`() = runBlocking {
        fake.on("GET", members, page(listOf(MemberFixtures.member(id = "m1")), next = "c1"), page(listOf(MemberFixtures.member(id = "m2")), next = null))
        val v = vm(ActingRole.manager)
        v.load()
        assertEquals("c1", v.state.value.nextCursor)
        v.loadMore()
        assertEquals(listOf("m1", "m2"), v.state.value.results.map { it.id })
        assertEquals("c1", asked().last()["cursor"])
        assertNull(v.state.value.nextCursor)
        assertTrue(!v.state.value.loadingMore)
    }

    @Test fun `loadMore after a newer search is dropped`() = runBlocking {
        fake.on("GET", members) { r ->
            when {
                r.query.isEmpty() -> page(listOf(MemberFixtures.member(id = "m1")), next = "c1")
                "cursor=c1" in r.query -> page(listOf(MemberFixtures.member(id = "late")), next = null)
                else -> page(listOf(MemberFixtures.member(id = "found")), next = null)
            }
        }
        val v = vm(ActingRole.manager)
        v.load()
        // The handler runs under the fake's lock, so the page-2 request is held after it is answered instead.
        val hold = fake.hold("GET", members, once = true)
        val more = launch(Dispatchers.Default) { v.loadMore() }
        withTimeout(5_000) { while (fake.requestsTo("GET", members).size < 2) delay(10) }
        v.search("x")
        hold.release()
        more.join()
        assertEquals(listOf("found"), v.state.value.results.map { it.id })
        assertTrue(!v.state.value.loadingMore)
    }

    @Test fun `no cursor means no more pages`() = runBlocking {
        fake.on("GET", members, page(listOf(MemberFixtures.member())))
        val v = vm(ActingRole.manager)
        v.load()
        assertNull(v.state.value.nextCursor)
        v.loadMore()
        assertEquals(1, asked().size)
    }

    @Test fun `a member already on the first page is not added twice by loadMore`() = runBlocking {
        fake.on("GET", members, page(listOf(MemberFixtures.member(id = "m1")), next = "c1"), page(listOf(MemberFixtures.member(id = "m1"), MemberFixtures.member(id = "m2")), next = null))
        val v = vm(ActingRole.manager)
        v.load()
        v.loadMore()
        assertEquals(listOf("m1", "m2"), v.state.value.results.map { it.id })
    }

    @Test fun `a failed newer search clears loadingMore`() = runBlocking {
        fake.on("GET", members) { r ->
            when {
                r.query.isEmpty() -> page(listOf(MemberFixtures.member(id = "m1")), next = "c1")
                "cursor=c1" in r.query -> page(listOf(MemberFixtures.member(id = "late")), next = null)
                else -> Answer.problem(500, "INTERNAL")
            }
        }
        val v = vm(ActingRole.manager)
        v.load()
        val hold = fake.hold("GET", members, once = true)
        val more = launch(Dispatchers.Default) { v.loadMore() }
        withTimeout(5_000) { while (fake.requestsTo("GET", members).size < 2) delay(10) }
        v.search("x")
        hold.release()
        more.join()
        assertTrue(v.state.value.error != null)
        assertTrue(!v.state.value.loadingMore)
    }

    @Test fun `timing reports firstRows and serverRows`() = runBlocking {
        fake.on("GET", members, page(listOf(MemberFixtures.member())))
        var t = -7_000_000L
        val seen = mutableListOf<Pair<String, Long>>()
        val v = MembersViewModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, meWithStaff(ActingRole.manager)), appScope(), 0,
            timing = { k, ms -> seen += k to ms }, nanoTime = { t += 7_000_000L; t },
        )
        v.load()
        assertEquals(listOf("members.firstRows" to 7L, "members.serverRows" to 7L), seen)
    }

    @Test fun `a search does not report timing`() = runBlocking {
        fake.on("GET", members, page(listOf(MemberFixtures.member())))
        val seen = mutableListOf<Pair<String, Long>>()
        val v = MembersViewModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, meWithStaff(ActingRole.manager)), appScope(), 0,
            timing = { k, ms -> seen += k to ms },
        )
        v.search("x")
        v.setAll(true)
        v.setInactiveOnly(true)
        assertTrue(seen.isEmpty())
    }
}
