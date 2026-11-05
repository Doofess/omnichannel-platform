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

    private fun vm(role: ActingRole, debounceMs: Long = 0) =
        MembersViewModel(fake.api, ActingContext(fake.api, "b1", role, MemberFixtures.meFor(role)), appScope(), debounceMs)

    private fun asked() = fake.requestsTo("GET", members).map { query(it.query) }

    @Test fun `a trainer starts on their own trainees`() = runBlocking {
        fake.on("GET", "/branches/b1/me/card", Answer.ok(StaffFixtures.cardOk))
        fake.on("GET", members, page(listOf(MemberFixtures.member())))
        val v = vm(ActingRole.trainer)
        v.load()
        assertEquals("s1", asked().single()["assigned_trainer_id"])
        assertEquals(1, v.state.value.results.size)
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
        val v = vm(ActingRole.trainer)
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
}
