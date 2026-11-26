package dev.omni.pilot.sales

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.sales.SalesFixtures.MONTHLY
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import java.time.Instant
import java.time.LocalDate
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

    private fun day(s: String) = LocalDate.parse(s)

    @Test fun `the first call asks from the 1st of the month 11 months ago to today`() = runBlocking {
        fake.on("GET", MONTHLY, SalesFixtures.report())
        val m = model()
        assertEquals(day("2025-12-01"), m.state.value.from)
        assertEquals(day("2026-11-10"), m.state.value.to)
        m.load()
        assertEquals(listOf("from=2025-12-01&to=2026-11-10"), queries())
        assertEquals("manager", fake.requestsTo("GET", MONTHLY).single().headers["x-acting-role"])
        assertTrue(m.state.value.loaded)
    }

    @Test fun `rows come newest first`() = runBlocking {
        fake.on("GET", MONTHLY, SalesFixtures.report(SalesFixtures.month("2026-09"), SalesFixtures.month("2026-10"), SalesFixtures.month("2026-11")))
        val m = model()
        m.load()
        assertEquals(listOf("2026-11", "2026-10", "2026-09"), m.state.value.months.map { it.month })
    }

    @Test fun `a new From day and a valid range asks again`() = runBlocking {
        fake.on("GET", MONTHLY, SalesFixtures.report())
        val m = model()
        m.setFrom(day("2025-11-15"))
        assertEquals(day("2025-11-15"), m.state.value.from)
        assertNull(m.state.value.problem)
        m.load()
        m.setTo(day("2026-10-31"))
        assertEquals(day("2026-10-31"), m.state.value.to)
        m.load()
        assertEquals(listOf("from=2025-11-15&to=2026-11-10", "from=2025-11-15&to=2026-10-31"), queries())
    }

    @Test fun `a range that touches more than 24 months sets the problem and makes no call`() = runBlocking {
        fake.on("GET", MONTHLY, SalesFixtures.report())
        val m = model()
        m.setFrom(day("2024-10-31"))
        assertEquals(RangeProblem.TooLong, m.state.value.problem)
        m.load()
        assertEquals(0, fake.requests.size)
    }

    @Test fun `a backwards range sets the order problem and makes no call`() = runBlocking {
        fake.on("GET", MONTHLY, SalesFixtures.report())
        val m = model()
        m.setFrom(day("2026-11-11"))
        assertEquals(RangeProblem.Order, m.state.value.problem)
        m.load()
        assertEquals(0, fake.requests.size)
    }

    @Test fun `choosing a day back inside a valid range clears the problem`() = runBlocking {
        val m = model()
        m.setFrom(day("2026-11-11"))
        assertEquals(RangeProblem.Order, m.state.value.problem)
        m.setFrom(day("2026-11-10"))
        assertNull(m.state.value.problem)
    }

    @Test fun `today comes from the model's clock in Jerusalem`() {
        assertEquals(day("2026-11-10"), model().today())
        assertEquals(day("2026-12-01"), MonthlyModel(fake.api, SalesFixtures.manager(fake)) { Instant.parse("2026-11-30T22:30:00Z") }.today())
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
        m.setTo(day("2026-11-09"))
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
            if (r.query == "from=2025-12-01&to=2026-11-10") {
                SalesFixtures.report(SalesFixtures.month("2026-11", p = 9 to 900))
            } else {
                SalesFixtures.report(SalesFixtures.month("2026-10", p = 1 to 100))
            }
        }
        val hold = fake.hold("GET", MONTHLY, once = true)
        val m = model()
        val slow = launch(Dispatchers.IO) { m.load() }
        while (!hold.isReached) kotlinx.coroutines.delay(5)
        m.setFrom(day("2026-01-01"))
        m.load()
        hold.release()
        slow.join()
        assertEquals(listOf("2026-10"), m.state.value.months.map { it.month })
        assertEquals(day("2026-01-01"), m.state.value.from)
    }

    @Test fun `a slow answer for the same months but other days cannot overwrite the new one`() = runBlocking {
        fake.on("GET", MONTHLY) { r ->
            if (r.query == "from=2025-12-01&to=2026-11-10") {
                SalesFixtures.report(SalesFixtures.month("2026-11", p = 9 to 900))
            } else {
                SalesFixtures.report(SalesFixtures.month("2026-11", p = 1 to 100))
            }
        }
        val hold = fake.hold("GET", MONTHLY, once = true)
        val m = model()
        val slow = launch(Dispatchers.IO) { m.load() }
        while (!hold.isReached) kotlinx.coroutines.delay(5)
        m.setTo(day("2026-11-09"))
        m.load()
        hold.release()
        slow.join()
        assertEquals(1, m.state.value.months.single().personal.packages)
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
