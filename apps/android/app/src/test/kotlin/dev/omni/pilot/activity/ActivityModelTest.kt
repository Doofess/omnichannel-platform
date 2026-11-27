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

    @Test fun `a reload keeps the pages already loaded, the new row first, and the next page asks by the second cursor`() = runBlocking {
        fake.on(
            "GET", PATH,
            page(listOf(notice("n3", "2026-11-03T10:00:00Z"), notice("n2", "2026-11-03T09:00:00Z")), "c1"),
            page(listOf(notice("n1", "2026-11-03T08:00:00Z"), notice("n0", "2026-11-03T07:00:00Z")), "c2"),
            page(listOf(notice("n4", "2026-11-03T11:00:00Z"), notice("n3", "2026-11-03T10:00:00Z"), notice("n2", "2026-11-03T09:00:00Z")), "c1b"),
            page(listOf(notice("n_1", "2026-11-03T06:00:00Z")), null),
        )
        val m = model()
        m.refresh()
        m.loadMore()
        m.refresh()
        assertEquals(listOf("n4", "n3", "n2", "n1", "n0"), m.state.value.items.map { it.id })
        assertTrue(m.state.value.hasMore)
        m.loadMore()
        assertTrue(fake.requestsTo("GET", PATH).last().query, "cursor=c2" in fake.requestsTo("GET", PATH).last().query)
        assertEquals(listOf("n4", "n3", "n2", "n1", "n0", "n_1"), m.state.value.items.map { it.id })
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

    @Test fun `a reload compares times to the microsecond, then by id`() = runBlocking {
        fake.on(
            "GET", PATH,
            page(listOf(notice("a", "2026-11-03T09:00:00.000002Z")), "c1"),
            page(listOf(notice("older", "2026-11-03T09:00:00.000001Z"), notice("tieLow", "2026-11-03T09:00:00.000002Z"), notice("newer", "2026-11-03T09:00:00.000003Z")), "c2"),
            page(listOf(notice("b", "2026-11-03T09:00:00.000002Z")), "c1b"),
        )
        val m = model()
        m.refresh()
        m.loadMore()
        // Held: a, older, tieLow, newer. Page 1 now ends at b (same instant as a and tieLow).
        m.refresh()
        // Kept below b: older (earlier instant) and "a" (same instant, smaller id than "b"); "tieLow" > "b" by id and "newer" is later.
        assertEquals(listOf("b", "a", "older"), m.state.value.items.map { it.id })
    }

    @Test fun `a role with no request power sees no Requests chip`() {
        assertTrue(model().sees)
        val member = ActivityModel(fake.api, ActingContext(fake.api, "b1", ActingRole.member, dev.omni.pilot.appointments.member.MemberFixtures.me), count) { now }
        assertFalse(member.sees)
    }
}
