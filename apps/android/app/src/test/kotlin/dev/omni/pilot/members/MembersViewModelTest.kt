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

    private fun vm(role: ActingRole, debounceMs: Long = 0, withStaffId: Boolean = true, lists: MemberListCache = MemberListCache()) =
        MembersViewModel(fake.api, ActingContext(fake.api, "b1", role, if (withStaffId) meWithStaff(role) else MemberFixtures.meFor(role)), appScope(), debounceMs, lists = lists)

    private fun key(role: ActingRole, account: String = "a1") = MemberListKey(account, "b1", role)

    private fun ids(rows: List<dev.omni.pilot.api.model.Member>) = rows.map { it.id }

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

    /** A manager's opening answer kept under account a1, as an earlier open of the screen leaves it. */
    private fun seeded(lists: MemberListCache, vararg rows: String) = runBlocking {
        fake.on("GET", members, page(rows.map { MemberFixtures.member(id = it) }))
        vm(ActingRole.manager, lists = lists).load()
    }

    private fun trainerPages() = fake.on("GET", members) { r ->
        when {
            "cursor=c1" in r.query -> page(listOf(MemberFixtures.member(id = "late")), next = "c9")
            "assigned_trainer_id" !in r.query -> page(listOf(MemberFixtures.member(id = "found")), next = "c2")
            else -> page(listOf(MemberFixtures.member(id = "m1")), next = "c1")
        }
    }

    @Test fun `changing the query hides load more until the new answer`() = runBlocking {
        trainerPages()
        val v = vm(ActingRole.trainer)
        v.load()
        assertEquals("c1", v.state.value.nextCursor)
        val hold = fake.hold("GET", members, once = true)
        val job = launch(Dispatchers.Default) { v.setAll(true) }
        waitReached(hold)
        assertNull(v.state.value.nextCursor)
        assertTrue(!v.state.value.loadingMore)
        hold.release()
        job.join()
        assertEquals("c2", v.state.value.nextCursor)
    }

    @Test fun `a load more that lands after the query changed is dropped`() = runBlocking {
        trainerPages()
        val v = vm(ActingRole.trainer)
        v.load()
        val hold = fake.hold("GET", members)
        val all = launch(Dispatchers.Default) { v.setAll(true) }
        waitReached(hold)
        // The new answer lands first; the load more (if it goes out at all) lands after it.
        val moreHold = fake.hold("GET", members)
        val more = launch(Dispatchers.Default) { v.loadMore() }
        delay(300)
        hold.release()
        all.join()
        moreHold.release()
        more.join()
        assertEquals(listOf("found"), v.state.value.results.map { it.id })
        assertEquals("c2", v.state.value.nextCursor)
    }

    private suspend fun waitReached(hold: dev.omni.pilot.testing.Hold) = withTimeout(5_000) { while (!hold.isReached) delay(10) }

    @Test fun `the kept list shows at once, marked refreshing, then the answer replaces it`() = runBlocking {
        val lists = MemberListCache()
        seeded(lists, "m1")
        fake.on("GET", members, page(listOf(MemberFixtures.member(id = "m2"))))
        val hold = fake.hold("GET", members, once = true)
        val v = vm(ActingRole.manager, lists = lists)
        val job = launch(Dispatchers.Default) { v.load() }
        waitReached(hold)
        assertEquals(listOf("m1"), ids(v.state.value.results))
        assertTrue(v.state.value.refreshing)
        hold.release()
        job.join()
        assertEquals(listOf("m2"), ids(v.state.value.results))
        assertTrue(!v.state.value.refreshing)
        assertEquals(listOf("m2"), ids(lists.get(key(ActingRole.manager))!!))
    }

    @Test fun `a failed refresh keeps the kept rows, shows the error and stops refreshing`() = runBlocking {
        val lists = MemberListCache()
        seeded(lists, "m1")
        fake.on("GET", members, Answer.problem(500, "INTERNAL"))
        val v = vm(ActingRole.manager, lists = lists)
        v.load()
        assertEquals(listOf("m1"), ids(v.state.value.results))
        assertTrue(v.state.value.error != null)
        assertTrue(!v.state.value.refreshing)
    }

    @Test fun `a refusal of the refresh drops the kept rows`() = runBlocking {
        val lists = MemberListCache()
        seeded(lists, "m1")
        fake.on("GET", members, Answer.problem(403, "STAFF_GRANT_REQUIRED"))
        val v = vm(ActingRole.manager, lists = lists)
        v.load()
        assertTrue(v.state.value.results.isEmpty())
        assertTrue(v.state.value.error != null)
        assertTrue(!v.state.value.refreshing)
        assertNull(lists.get(key(ActingRole.manager)))
        fake.on("GET", members, Answer.NetworkFailure)
        val third = vm(ActingRole.manager, lists = lists)
        third.load()
        assertTrue("nothing kept for the next open", third.state.value.results.isEmpty())
    }

    @Test fun `an offline refresh keeps the kept rows`() = runBlocking {
        val lists = MemberListCache()
        seeded(lists, "m1")
        fake.on("GET", members, Answer.NetworkFailure)
        val v = vm(ActingRole.manager, lists = lists)
        v.load()
        assertEquals(listOf("m1"), ids(v.state.value.results))
        assertTrue(v.state.value.error != null)
        assertEquals(listOf("m1"), ids(lists.get(key(ActingRole.manager))!!))
    }

    @Test fun `a search, all members, inactive only and load more do not write the kept list`() = runBlocking {
        val lists = MemberListCache()
        fake.on("GET", members) { r ->
            when {
                "cursor=c1" in r.query -> page(listOf(MemberFixtures.member(id = "m2")))
                r.query.isEmpty() -> page(listOf(MemberFixtures.member(id = "m1")), next = "c1")
                else -> page(listOf(MemberFixtures.member(id = "other")))
            }
        }
        val manager = vm(ActingRole.manager, lists = lists)
        manager.search("x")
        manager.setInactiveOnly(true)
        assertNull(lists.get(key(ActingRole.manager)))
        val opened = vm(ActingRole.manager, lists = lists)
        opened.load()
        assertEquals(listOf("m1"), ids(lists.get(key(ActingRole.manager))!!))
        opened.loadMore()
        assertEquals(listOf("m1", "m2"), ids(opened.state.value.results))
        assertEquals(listOf("m1"), ids(lists.get(key(ActingRole.manager))!!))
        val trainer = vm(ActingRole.trainer, lists = lists)
        trainer.setAll(true)
        assertEquals("the all-members answer shows", listOf("m1"), ids(trainer.state.value.results))
        assertNull(lists.get(key(ActingRole.trainer)))
    }

    @Test fun `a late opening answer does not replace a search typed meanwhile`() = runBlocking {
        val lists = MemberListCache()
        fake.on("GET", members) { r ->
            if (r.query.isEmpty()) page(listOf(MemberFixtures.member(id = "opening"))) else page(listOf(MemberFixtures.member(id = "found")))
        }
        val hold = fake.hold("GET", members, once = true)
        val v = vm(ActingRole.manager, lists = lists)
        val job = launch(Dispatchers.Default) { v.load() }
        waitReached(hold)
        v.search("x")
        hold.release()
        job.join()
        assertEquals(listOf("found"), ids(v.state.value.results))
        assertTrue(!v.state.value.refreshing)
        assertNull("a superseded opening answer is not kept", lists.get(key(ActingRole.manager)))
    }

    @Test fun `another role does not see the kept list`() = runBlocking {
        val lists = MemberListCache()
        seeded(lists, "m1")
        fake.on("GET", members, page(listOf(MemberFixtures.member(id = "m2"))))
        val hold = fake.hold("GET", members, once = true)
        val v = vm(ActingRole.receptionist, lists = lists)
        val job = launch(Dispatchers.Default) { v.load() }
        waitReached(hold)
        assertTrue(v.state.value.results.isEmpty())
        assertTrue(!v.state.value.refreshing)
        hold.release()
        job.join()
    }

    @Test fun `another account on the same branch and role does not see it`() = runBlocking {
        val lists = MemberListCache()
        seeded(lists, "m1")
        fake.on("GET", members, page(listOf(MemberFixtures.member(id = "m2"))))
        val hold = fake.hold("GET", members, once = true)
        val me = meWithStaff(ActingRole.manager).copy(account_id = "a2")
        val v = MembersViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, me), appScope(), 0, lists = lists)
        val job = launch(Dispatchers.Default) { v.load() }
        waitReached(hold)
        assertTrue(v.state.value.results.isEmpty())
        assertTrue(!v.state.value.refreshing)
        hold.release()
        job.join()
        assertEquals(listOf("m2"), ids(lists.get(key(ActingRole.manager, "a2"))!!))
        assertEquals(listOf("m1"), ids(lists.get(key(ActingRole.manager))!!))
    }

    @Test fun `an opening answer that lands after sign-out is not kept`() = runBlocking {
        val lists = MemberListCache()
        seeded(lists, "m1")
        fake.on("GET", members, page(listOf(MemberFixtures.member(id = "m2"))))
        val hold = fake.hold("GET", members, once = true)
        val v = vm(ActingRole.manager, lists = lists)
        val job = launch(Dispatchers.Default) { v.load() }
        waitReached(hold)
        lists.clear()
        hold.release()
        job.join()
        assertNull(lists.get(key(ActingRole.manager)))
    }

    @Test fun `a member change re-reads and updates the kept list`() = runBlocking {
        val lists = MemberListCache()
        fake.on("GET", members) { r ->
            if (r.query.isEmpty()) page(listOf(MemberFixtures.member(id = "m1"))) else page(listOf(MemberFixtures.member(id = "x")))
        }
        val v = vm(ActingRole.manager, lists = lists)
        v.load()
        val before = MemberChanges.subscribers.value
        val job = launch(Dispatchers.Default) { v.watch() }
        try {
            withTimeout(5_000) {
                MemberChanges.subscribers.first { it > before }
                fake.on("GET", members) { r ->
                    if (r.query.isEmpty()) page(listOf(MemberFixtures.member(id = "m2"), MemberFixtures.member(id = "m3"))) else page(listOf(MemberFixtures.member(id = "x")))
                }
                MemberChanges.changed("m2")
                while (lists.get(key(ActingRole.manager))?.map { it.id } != listOf("m2", "m3")) delay(10)
            }
            // With a search showing, a change re-reads that search and leaves the kept list alone.
            v.search("x")
            val asked = asked().size
            MemberChanges.changed("m2")
            withTimeout(5_000) { while (asked().size <= asked) delay(10) }
            delay(200)
            assertEquals(listOf("m2", "m3"), ids(lists.get(key(ActingRole.manager))!!))
        } finally {
            job.cancel()
        }
    }

    @Test fun `a kept list reports firstRows when it shows and serverRows when the server answers`() = runBlocking {
        val lists = MemberListCache()
        seeded(lists, "m1")
        fake.on("GET", members, page(listOf(MemberFixtures.member(id = "m2"))))
        var t = -7_000_000L
        val seen = mutableListOf<Pair<String, Long>>()
        val v = MembersViewModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, meWithStaff(ActingRole.manager)), appScope(), 0,
            timing = { k, ms -> seen += k to ms }, nanoTime = { t += 7_000_000L; t }, lists = lists,
        )
        v.load()
        assertEquals(listOf("members.firstRows" to 7L, "members.serverRows" to 14L), seen)
    }
}
