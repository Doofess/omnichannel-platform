package dev.omni.pilot.requests

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.requests.RequestFixtures.BASE
import dev.omni.pilot.requests.RequestFixtures.json
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RequestsModelTest {
    private val fake = FakeApi()
    private val now = Instant.parse("2026-11-03T08:00:00Z")
    private val managerMe = RequestFixtures.me(
        ActingRole.manager, "s1",
        "requests.decide_free_workout", "requests.decide_no_charge", "credits.grant_free_workout", "credits.cancel_no_charge",
    )

    private fun model(role: ActingRole = ActingRole.manager, me: dev.omni.pilot.api.model.Me = managerMe) =
        RequestsModel(fake.api, ActingContext(fake.api, "b1", role, me)) { now }

    private fun byState(state: String) = fake.requestsTo("GET", BASE).filter { it.query == "state=$state" }

    @Test fun `a role that sees no requests makes no call`() = runBlocking {
        val m = model(ActingRole.member, MemberFixtures.me)
        m.refresh()
        assertEquals(0, fake.requests.size)
        assertTrue(m.state.value.loaded)
        assertTrue(m.state.value.open.isEmpty())
    }

    @Test fun `refresh loads open, approved and rejected, orders open oldest first, caps recent at 20 and counts decidable without own rows`() = runBlocking {
        fun decided(n: Int, s: String) = json(id = "$s$n", state = s, decidedAt = Instant.parse("2026-11-02T00:00:00Z").plusSeconds(60L * n).toString())
        fake.on("GET", BASE) { r ->
            when (r.query) {
                "state=open" -> RequestFixtures.list(
                    json(id = "new", createdAt = "2026-11-02T00:00:00Z"),
                    json(id = "own", createdAt = "2026-11-01T12:00:00Z", by = "s1", role = "manager"),
                    json(id = "old", createdAt = "2026-11-01T00:00:00Z"),
                )
                "state=approved" -> RequestFixtures.list(*Array(15) { decided(it, "approved") })
                "state=rejected" -> RequestFixtures.list(*Array(15) { decided(it + 20, "rejected") })
                else -> Answer.problem(400, "VALIDATION")
            }
        }
        val m = model()
        m.refresh()
        val s = m.state.value
        assertEquals(1, byState("open").size)
        assertEquals(1, byState("approved").size)
        assertEquals(1, byState("rejected").size)
        assertEquals(listOf("old", "own", "new"), s.open.map { it.id })
        assertEquals(20, s.recent.size)
        assertEquals("rejected34", s.recent[0].id)
        assertEquals("the own row is not decidable", 2, s.decidable)
        assertTrue(s.loaded)
        assertNull(s.error)
        assertEquals("old", m.current("old")?.id)
        assertEquals("rejected34", m.current("rejected34")?.id)
        assertNull(m.current("missing"))
        assertEquals(now, m.now())
    }

    @Test fun `a row the other decider approved leaves open and shows under recent with the winner's name`() = runBlocking {
        // Review Focus 1: after the loser's REQUEST_CLOSED the reload finds the row approved by the winner.
        var decided = false
        fake.on("GET", BASE) { r ->
            when (r.query) {
                "state=open" -> if (decided) RequestFixtures.list() else RequestFixtures.list(json(id = "r1"))
                "state=approved" -> if (decided) RequestFixtures.list(json(id = "r1", state = "approved", decidedBy = "Mia Boss", decidedAt = "2026-11-03T07:00:00Z")) else RequestFixtures.list()
                else -> RequestFixtures.list()
            }
        }
        val m = model()
        m.refresh()
        assertEquals(listOf("r1"), m.state.value.open.map { it.id })
        decided = true
        m.refresh()
        assertTrue(m.state.value.open.isEmpty())
        assertEquals(listOf("r1"), m.state.value.recent.map { it.id })
        assertEquals("Mia Boss", m.state.value.recent[0].decided_by?.display_name)
    }

    @Test fun `a failed read keeps the rows and shows the error`() = runBlocking {
        fake.on("GET", BASE, RequestFixtures.list(json()))
        val m = model()
        m.refresh()
        fake.on("GET", BASE, Answer.NetworkFailure)
        m.refresh()
        assertEquals(1, m.state.value.open.size)
        assertEquals("common.networkError", m.state.value.error)
    }

    // Issue #152: the three lists are different states, so they stay three calls, but they are sent together.
    @Test fun `the three lists are asked for at once, not one after another`() = runBlocking {
        fake.on("GET", BASE) { RequestFixtures.list() }
        val held = fake.hold("GET", BASE)
        val m = model()
        val loading = launch(Dispatchers.IO) { m.refresh() }
        try {
            awaitUntil { fake.requestsTo("GET", BASE).size == 3 }
        } finally {
            held.release()
        }
        loading.join()
        assertEquals(setOf("state=open", "state=approved", "state=rejected"), fake.requestsTo("GET", BASE).map { it.query }.toSet())
        assertTrue(m.state.value.loaded)
        assertNull(m.state.value.error)
    }

    @Test fun `one failed list of the three keeps the rows shown and shows the error`() = runBlocking {
        var failApproved = false
        fake.on("GET", BASE) { r ->
            when {
                r.query == "state=open" -> RequestFixtures.list(json(id = "r1"))
                r.query == "state=approved" && failApproved -> Answer.NetworkFailure
                else -> RequestFixtures.list()
            }
        }
        val m = model()
        m.refresh()
        failApproved = true
        m.refresh()
        assertEquals(listOf("r1"), m.state.value.open.map { it.id })
        assertEquals("common.networkError", m.state.value.error)
    }

    @Test fun `a change event refreshes`() = runBlocking {
        fake.on("GET", BASE) { r ->
            val open = fake.requestsTo("GET", BASE).count { it.query == "state=open" }
            if (r.query == "state=open") RequestFixtures.list(json(id = "r$open")) else RequestFixtures.list()
        }
        val m = model()
        m.refresh()
        val watching = launch(Dispatchers.Unconfined) { m.watch() }
        awaitUntil { RequestChanges.subscribers.value > 0 }
        RequestChanges.changed("r1")
        awaitUntil { m.state.value.open.firstOrNull()?.id == "r2" }
        assertEquals(2, byState("open").size)
        watching.cancel()
    }

    @Test fun `a request opened by id reads it, shows a decided one and treats NOT_FOUND as gone`() = runBlocking {
        fake.on("GET", "$BASE/r1", Answer.ok(json(state = "approved", decidedBy = "Maya", note = "ok", decidedAt = "2026-11-02T00:00:00Z")))
        val acting = ActingContext(fake.api, "b1", ActingRole.manager, managerMe)
        val d = RequestDetailModel(fake.api, acting, "r1")
        assertEquals(RequestDetailState.Loading, d.state.value)
        d.load()
        val loaded = d.state.value as RequestDetailState.Loaded
        assertEquals("approved", loaded.request.state.value)
        assertEquals("manager", fake.requestsTo("GET", "$BASE/r1").single().headers["x-acting-role"])

        val missing = RequestDetailModel(fake.api, acting, "r9")
        missing.load()
        assertEquals(RequestDetailState.Gone, missing.state.value)

        fake.on("GET", "$BASE/r2", Answer.NetworkFailure)
        val failed = RequestDetailModel(fake.api, acting, "r2")
        failed.load()
        assertEquals(RequestDetailState.Failed("common.networkError"), failed.state.value)
        assertFalse(failed.state.value is RequestDetailState.Loaded)
    }
}
