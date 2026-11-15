package dev.omni.pilot.sales

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.sales.SalesFixtures.MONTHLY
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MonthlyModelTest {
    private val fake = FakeApi()
    private val now = Instant.parse("2026-11-10T10:00:00Z")

    private fun model(acting: ActingContext = SalesFixtures.manager(fake)) = MonthlyModel(fake.api, acting) { now }

    private fun queries() = fake.requestsTo("GET", MONTHLY).map { it.query }

    @Test fun `the first call asks for the last twelve months`() = runBlocking {
        fake.on("GET", MONTHLY, SalesFixtures.report())
        val m = model()
        assertEquals("2025-12", m.state.value.from)
        assertEquals("2026-11", m.state.value.to)
        m.load()
        assertEquals(listOf("from=2025-12&to=2026-11"), queries())
        assertEquals("manager", fake.requestsTo("GET", MONTHLY).single().headers["x-acting-role"])
        assertTrue(m.state.value.loaded)
    }

    @Test fun `rows come newest first`() = runBlocking {
        fake.on("GET", MONTHLY, SalesFixtures.report(SalesFixtures.month("2026-09"), SalesFixtures.month("2026-10"), SalesFixtures.month("2026-11")))
        val m = model()
        m.load()
        assertEquals(listOf("2026-11", "2026-10", "2026-09"), m.state.value.months.map { it.month })
    }

    @Test fun `a step moves one month and a valid range asks again`() = runBlocking {
        fake.on("GET", MONTHLY, SalesFixtures.report())
        val m = model()
        m.stepFrom(-1)
        assertEquals("2025-11", m.state.value.from)
        assertNull(m.state.value.problem)
        m.load()
        m.stepTo(-1)
        assertEquals("2026-10", m.state.value.to)
        m.load()
        assertEquals(listOf("from=2025-11&to=2026-11", "from=2025-11&to=2026-10"), queries())
    }

    @Test fun `a range that is longer than 24 months sets the problem and makes no call`() = runBlocking {
        fake.on("GET", MONTHLY, SalesFixtures.report())
        val m = model()
        repeat(13) { m.stepFrom(-1) }
        assertEquals("2024-11", m.state.value.from)
        assertEquals(RangeProblem.TooLong, m.state.value.problem)
        m.load()
        assertEquals(0, fake.requests.size)
    }

    @Test fun `a backwards range sets the order problem and makes no call`() = runBlocking {
        fake.on("GET", MONTHLY, SalesFixtures.report())
        val m = model()
        m.stepFrom(12)
        assertEquals("2026-12", m.state.value.from)
        assertEquals(RangeProblem.Order, m.state.value.problem)
        m.load()
        assertEquals(0, fake.requests.size)
    }

    @Test fun `stepping back into a valid range clears the problem`() = runBlocking {
        val m = model()
        m.stepFrom(12)
        assertEquals(RangeProblem.Order, m.state.value.problem)
        m.stepFrom(-1)
        assertNull(m.state.value.problem)
    }

    @Test fun `a failed reload keeps the rows and sets the error`() = runBlocking {
        var fail = false
        fake.on("GET", MONTHLY) { if (fail) Answer.problem(500, "INTERNAL") else SalesFixtures.report(SalesFixtures.month("2026-11", p = 2 to 200)) }
        val m = model()
        m.load()
        assertEquals(1, m.state.value.months.size)
        assertNull(m.state.value.error)
        fail = true
        m.load()
        assertEquals("the rows stay", listOf("2026-11"), m.state.value.months.map { it.month })
        assertNotNull(m.state.value.error)
        fail = false
        m.load()
        assertNull("a good read clears the error", m.state.value.error)
    }

    @Test fun `a new range drops the old range's rows, even when its read fails`() = runBlocking {
        var fail = false
        fake.on("GET", MONTHLY) { if (fail) Answer.problem(500, "INTERNAL") else SalesFixtures.report(SalesFixtures.month("2026-11", p = 2 to 200)) }
        val m = model()
        m.load()
        assertEquals(listOf("2026-11"), m.state.value.months.map { it.month })
        m.stepTo(-1)
        assertTrue("the old range's rows are gone", m.state.value.months.isEmpty())
        assertFalse(m.state.value.loaded)
        fail = true
        m.load()
        assertTrue("a failed read for the new range shows no old rows", m.state.value.months.isEmpty())
        assertNotNull(m.state.value.error)
    }

    @Test fun `a first read that fails shows an error and no rows`() = runBlocking {
        fake.on("GET", MONTHLY, Answer.problem(500, "INTERNAL"))
        val m = model()
        m.load()
        assertNotNull(m.state.value.error)
        assertTrue(m.state.value.months.isEmpty())
        assertFalse(m.state.value.loaded)
    }

    @Test fun `a slow answer for an old range cannot overwrite the new one`() = runBlocking {
        // A handler runs under the fake's lock, so it must not block: the held answer waits in a one-shot hold instead.
        fake.on("GET", MONTHLY) { r ->
            if (r.query == "from=2025-12&to=2026-11") {
                SalesFixtures.report(SalesFixtures.month("2026-11", p = 9 to 900))
            } else {
                SalesFixtures.report(SalesFixtures.month("2026-10", p = 1 to 100))
            }
        }
        val hold = fake.hold("GET", MONTHLY, once = true)
        val m = model()
        val slow = launch(Dispatchers.IO) { m.load() }
        while (!hold.isReached) kotlinx.coroutines.delay(5)
        m.stepFrom(1)
        m.load()
        hold.release()
        slow.join()
        assertEquals(listOf("2026-10"), m.state.value.months.map { it.month })
        assertEquals("2026-01", m.state.value.from)
    }

    @Test fun `a role without totals makes no call`() = runBlocking {
        val m = model(SalesFixtures.receptionist(fake))
        m.load()
        assertEquals(0, fake.requests.size)
        assertTrue(m.state.value.loaded)
    }

    @Test fun `a role with no permission list makes no call`() = runBlocking {
        val m = model(ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.me))
        m.load()
        assertEquals(0, fake.requests.size)
    }
}
