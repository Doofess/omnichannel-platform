package dev.omni.pilot.activity

import dev.omni.pilot.activity.ActivityFixtures.COUNT
import dev.omni.pilot.activity.ActivityFixtures.NOTICES
import dev.omni.pilot.activity.ActivityFixtures.PATH
import dev.omni.pilot.activity.ActivityFixtures.count
import dev.omni.pilot.activity.ActivityFixtures.notice
import dev.omni.pilot.activity.ActivityFixtures.page
import dev.omni.pilot.activity.ActivityFixtures.request
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.requests.DecideMode
import dev.omni.pilot.requests.RequestChanges
import dev.omni.pilot.requests.RequestFixtures
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import java.time.Instant
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ActivityModelTest {
    private val fake = FakeApi()
    private val now = Instant.parse("2026-11-03T08:00:00Z")
    private val managerMe = RequestFixtures.me(
        ActingRole.manager, "s1",
        "requests.decide_free_workout", "requests.decide_no_charge", "credits.grant_free_workout", "credits.cancel_no_charge",
    )
    private val count = ActivityCount(fake.api, "b1", ActingRole.manager)
    private fun model() = ActivityModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, managerMe), count) { now }

    @Test fun `paging drops an id it already holds and asks for the next page by its cursor`() = runBlocking {
        fake.on("GET", PATH, page(listOf(notice("n1"), notice("n2")), "c1"), page(listOf(notice("n2"), notice("n3")), null))
        val m = model()
        m.refresh()
        assertEquals(listOf("n1", "n2"), m.state.value.items.map { it.id })
        assertTrue(m.state.value.hasMore)
        m.loadMore()
        assertEquals(listOf("n1", "n2", "n3"), m.state.value.items.map { it.id })
        assertFalse(m.state.value.hasMore)
        val calls = fake.requestsTo("GET", PATH)
        assertEquals("manager", calls[0].headers["x-acting-role"])
        assertTrue(calls[0].query, "cursor" !in calls[0].query)
        assertTrue(calls[1].query, "cursor=c1" in calls[1].query)
        m.loadMore()
        assertEquals("nothing more to load", 2, fake.requestsTo("GET", PATH).size)
    }

    @Test fun `a filter change reads from a null cursor and replaces the list`() = runBlocking {
        fake.on("GET", PATH) { r ->
            when {
                "filter=unread" in r.query -> page(listOf(notice("u1")), null)
                "cursor=c1" in r.query -> page(listOf(notice("n3")), null)
                else -> page(listOf(notice("n1"), notice("n2")), "c1")
            }
        }
        val m = model()
        m.refresh()
        m.loadMore()
        m.setFilter(ActivityFilter.Unread)
        assertEquals(ActivityFilter.Unread, m.state.value.filter)
        assertEquals(listOf("u1"), m.state.value.items.map { it.id })
        val last = fake.requestsTo("GET", PATH).last()
        assertTrue(last.query, "filter=unread" in last.query && "cursor" !in last.query)
        m.setFilter(ActivityFilter.Requests)
        assertTrue(fake.requestsTo("GET", PATH).last().query.contains("filter=requests"))
    }

    @Test fun `opening a request posts each of its notice reads, then reads the count`() = runBlocking {
        fake.on("GET", PATH, page(listOf(request("r1", noticeIds = listOf("n1", "n2"))), null))
        fake.on("GET", COUNT, count(1))
        fake.on("POST", "$NOTICES/n1/read", Answer.ok("""{"id":"n1","read_at":"2026-11-03T08:01:00Z"}"""))
        fake.on("POST", "$NOTICES/n2/read", Answer.ok("""{"id":"n2","read_at":"2026-11-03T08:01:00Z"}"""))
        val m = model()
        m.refresh()
        count.refresh()
        val before = fake.requests.size
        m.open(m.state.value.items.single())
        val routes = fake.routes.drop(before)
        assertEquals(listOf("POST $NOTICES/n1/read", "POST $NOTICES/n2/read", "GET $COUNT"), routes)
        // The row is no longer marked unread here, and an open request the role may decide still asks for attention.
        val item = m.state.value.items.single()
        assertTrue(item.notice_ids.isEmpty())
        assertTrue(item.attention)
    }

    @Test fun `opening a request the role cannot decide drops its attention`() = runBlocking {
        fake.on("GET", PATH, page(listOf(request("r1", noticeIds = listOf("n1"), by = "s1", attention = true)), null))
        fake.on("GET", COUNT, count(0))
        fake.on("POST", "$NOTICES/n1/read", Answer.ok("""{"id":"n1","read_at":"2026-11-03T08:01:00Z"}"""))
        val m = model()
        m.refresh()
        m.open(m.state.value.items.single())
        assertFalse(m.state.value.items.single().attention)
    }

    @Test fun `a notice read from its page shows as read here`() = runBlocking {
        fake.on("GET", PATH, page(listOf(notice("n1"), request("r1", noticeIds = listOf("n2"), by = "s1", attention = true)), null))
        val m = model()
        m.refresh()
        m.markRead("n1", "2026-11-03T08:01:00Z")
        m.markRead("n2", "2026-11-03T08:01:00Z")
        val items = m.state.value.items
        assertFalse(items[0].attention)
        assertEquals("2026-11-03T08:01:00Z", items[0].notice?.read_at)
        assertTrue(items[1].notice_ids.isEmpty())
        assertFalse("not decidable and nothing unread", items[1].attention)
    }

    @Test fun `a decision reads the list and the count again`() = runBlocking {
        fake.on("GET", PATH, page(listOf(request("r1")), null), page(listOf(request("r1", state = "approved", version = 2)), null))
        fake.on("GET", COUNT, count(1), count(0))
        fake.on("POST", "${RequestFixtures.BASE}/r1/approve", Answer.ok(RequestFixtures.json(id = "r1", state = "approved", version = 2)))
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            val m = model()
            m.refresh()
            count.refresh()
            assertEquals(1, count.count.value)
            scope.launch { m.watch() }
            withTimeout(5_000) { while (RequestChanges.subscribers.value == 0) delay(10) }
            assertTrue(m.decide(DecideMode.Approve, "r1", scope).confirm())
            withTimeout(5_000) { while (count.count.value != 0) delay(10) }
            withTimeout(5_000) { while (m.state.value.items.singleOrNull()?.request?.state?.value != "approved") delay(10) }
            assertEquals(2, fake.requestsTo("GET", PATH).size)
            assertEquals(2, fake.requestsTo("GET", COUNT).size)
        } finally {
            scope.cancel()
        }
    }

    @Test fun `a failed read keeps the rows shown and names the error`() = runBlocking {
        fake.on("GET", PATH, page(listOf(notice("n1")), null), Answer.problem(500, "INTERNAL"))
        val m = model()
        m.refresh()
        m.refresh()
        assertEquals(listOf("n1"), m.state.value.items.map { it.id })
        assertTrue(m.state.value.error != null)
    }

    /** A server of notices numbered by [rows] (a bigger number is newer), paged by an offset cursor `c<offset>` like the API's. */
    private fun serve(rows: () -> List<Int>) = fake.on("GET", PATH) { r ->
        val limit = Regex("limit=(\\d+)").find(r.query)!!.groupValues[1].toInt()
        val from = Regex("cursor=c(\\d+)").find(r.query)?.groupValues?.get(1)?.toInt() ?: 0
        val all = rows().sortedDescending()
        page(all.drop(from).take(limit).map(::row), if (from + limit < all.size) "c${from + limit}" else null)
    }

    private fun row(i: Int) = notice("n%03d".format(i), Instant.parse("2026-11-01T00:00:00Z").plusSeconds(i * 60L).toString())
    private fun ids(rows: IntProgression) = rows.map { "n%03d".format(it) }
    private fun limits() = fake.requestsTo("GET", PATH).map { Regex("limit=(\\d+)").find(it.query)!!.groupValues[1].toInt() }

    @Test fun `a reload re-reads the loaded depth, so more than a page of new rows leave no gap`() = runBlocking {
        var server = (1..200).toList()
        serve { server }
        val m = model()
        m.refresh()
        m.loadMore()
        assertEquals(ids(200 downTo 141), m.state.value.items.map { it.id })
        server = (1..235).toList()
        m.refresh()
        // Held 60: limit 60, page 1 is 235..176 (newer than the old tail), page 2 is 175..116, which is not, so it stops there.
        assertEquals(ids(235 downTo 116), m.state.value.items.map { it.id })
        assertEquals(listOf(30, 30, 60, 60), limits())
        assertTrue(m.state.value.hasMore)
        m.loadMore()
        assertTrue(fake.requestsTo("GET", PATH).last().query, "cursor=c120" in fake.requestsTo("GET", PATH).last().query)
        assertEquals(ids(235 downTo 86), m.state.value.items.map { it.id })
    }

    @Test fun `a reload drops a held row the server no longer lists`() = runBlocking {
        var server = (1..100).toList()
        serve { server }
        val m = model()
        m.setFilter(ActivityFilter.Unread)
        m.loadMore()
        assertEquals(60, m.state.value.items.size)
        assertTrue("n050" in m.state.value.items.map { it.id })
        server = server - 50
        m.refresh()
        assertEquals(ids(100 downTo 51) + ids(49 downTo 40), m.state.value.items.map { it.id })
        assertFalse("n050" in m.state.value.items.map { it.id })
    }

    @Test fun `a reload asks for the loaded depth, between 30 and 100, and pages on only while it is still above the oldest held row`() = runBlocking {
        serve { (1..10).toList() }
        val small = model()
        small.refresh()
        small.refresh()
        assertEquals(listOf(30, 30), limits())

        serve { (1..300).toList() }
        val big = model()
        big.refresh()
        repeat(4) { big.loadMore() }
        assertEquals(150, big.state.value.items.size)
        val before = limits().size
        big.refresh()
        // 150 held: limit 100; page 1 ends above the oldest held row, page 2 ends below it.
        assertEquals(listOf(100, 100), limits().drop(before))
        assertEquals(ids(300 downTo 101), big.state.value.items.map { it.id })

        serve { (1..200).toList() }
        val same = model()
        same.refresh()
        same.loadMore()
        val mark = limits().size
        same.refresh()
        // 60 held and nothing new: page 1 ends on the oldest held row, which is not newer than itself, so one request.
        assertEquals(listOf(60), limits().drop(mark))
        assertEquals(60, same.state.value.items.size)
    }

    @Test fun `a reload that fails on a later page applies nothing`() = runBlocking {
        serve { (1..200).toList() }
        val m = model()
        m.refresh()
        m.loadMore()
        val held = m.state.value.items.map { it.id }
        fake.on("GET", PATH) { r -> if ("cursor=" in r.query) Answer.problem(500, "INTERNAL") else page((0 until 60).map { row(235 - it) }, "c60") }
        assertFalse(m.refresh())
        assertEquals(held, m.state.value.items.map { it.id })
        assertTrue(m.state.value.error != null)
    }

    @Test fun `a reload whose answer comes after the filter changed is dropped`() = runBlocking {
        fake.on("GET", PATH) { r -> if ("filter=unread" in r.query) page(listOf(notice("u1")), null) else page(listOf(notice("a1"), notice("a2")), null) }
        val m = model()
        m.refresh()
        val hold = fake.hold("GET", PATH, once = true)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            val reload = scope.async { m.refresh() }
            withTimeout(5_000) { while (!hold.isReached) delay(10) }
            val change = scope.launch { m.setFilter(ActivityFilter.Unread) }
            withTimeout(5_000) { while (m.state.value.filter != ActivityFilter.Unread) delay(10) }
            hold.release()
            assertFalse(reload.await())
            change.join()
            assertEquals(listOf("u1"), m.state.value.items.map { it.id })
        } finally {
            scope.cancel()
        }
    }

    @Test fun `a reload whose first page has no more pages is the whole list`() = runBlocking {
        fake.on(
            "GET", PATH,
            page(listOf(notice("n2", "2026-11-03T09:00:00Z")), "c1"),
            page(listOf(notice("n1", "2026-11-03T08:00:00Z")), null),
            page(listOf(notice("n2", "2026-11-03T09:00:00Z")), null),
        )
        val m = model()
        m.refresh()
        m.loadMore()
        m.refresh()
        assertEquals(listOf("n2"), m.state.value.items.map { it.id })
        assertFalse(m.state.value.hasMore)
    }

    @Test fun `a reload compares times to the microsecond to decide whether to page on`() = runBlocking {
        // Held: top and m (same millisecond, m 400 microseconds older), one page each.
        fake.on(
            "GET", PATH,
            page(listOf(notice("top", "2026-11-03T09:00:00.000900Z")), "c1"),
            page(listOf(notice("m", "2026-11-03T09:00:00.000500Z")), null),
            // Reload: page 1 ends on "top", newer than m only at microsecond precision, so a second request follows.
            page(listOf(notice("top", "2026-11-03T09:00:00.000900Z")), "c1b"),
            page(listOf(notice("m", "2026-11-03T09:00:00.000500Z")), null),
        )
        val m = model()
        m.refresh()
        m.loadMore()
        m.refresh()
        assertEquals(listOf("top", "m"), m.state.value.items.map { it.id })
        assertEquals(4, fake.requestsTo("GET", PATH).size)
    }

    @Test fun `a reload pages on when the last row has the oldest held row's time and a greater id, and stops on a smaller one`() = runBlocking {
        val t = "2026-11-03T09:00:00.000002Z"
        fake.on(
            "GET", PATH,
            page(listOf(notice("z", t)), "c1"),
            page(listOf(notice("b", t)), null),
            // Last fetched "z" (same time as the oldest held "b", greater id): newer, so page on.
            page(listOf(notice("z", t)), "c1b"),
            page(listOf(notice("b", t)), null),
            // Last fetched "a" (smaller id than "b"): not newer, so stop with this page.
            page(listOf(notice("a", t)), "c9"),
        )
        val m = model()
        m.refresh()
        m.loadMore()
        m.refresh()
        assertEquals(listOf("z", "b"), m.state.value.items.map { it.id })
        assertEquals(4, fake.requestsTo("GET", PATH).size)
        m.refresh()
        assertEquals(listOf("a"), m.state.value.items.map { it.id })
        assertEquals(5, fake.requestsTo("GET", PATH).size)
    }

    @Test fun `a role with no request power sees no Requests chip`() {
        assertTrue(model().sees)
        val member = ActivityModel(fake.api, ActingContext(fake.api, "b1", ActingRole.member, dev.omni.pilot.appointments.member.MemberFixtures.me), count) { now }
        assertFalse(member.sees)
    }
}
