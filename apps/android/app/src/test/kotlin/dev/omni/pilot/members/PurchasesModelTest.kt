package dev.omni.pilot.members

import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.sales.SalesFixtures
import dev.omni.pilot.sales.SalesFixtures.PURCHASES
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PurchasesModelTest {
    private val fake = FakeApi()

    private fun model(trainer: Boolean = false, permissions: Array<String>? = null): PurchasesModel {
        val acting = when {
            permissions != null && trainer -> SalesFixtures.trainerFor(fake, *permissions)
            permissions != null -> SalesFixtures.consultantFor(fake, *permissions)
            trainer -> SalesFixtures.trainerFor(fake)
            else -> SalesFixtures.consultantFor(fake)
        }
        return PurchasesModel(fake.api, acting, "m1")
    }

    private val one = SalesFixtures.history(listOf(SalesFixtures.purchase("s1")))

    @Test fun `a role with history read_counts reads the purchases with its acting role`() = runBlocking {
        fake.on("GET", PURCHASES, one)
        val m = model()
        assertTrue(m.state.value is PurchasesState.Loading)
        m.load()
        val loaded = m.state.value as PurchasesState.Loaded
        assertEquals(listOf("s1"), loaded.history.sales.map { it.sale_id })
        assertEquals("consultant", fake.requestsTo("GET", PURCHASES).single().headers["x-acting-role"])
    }

    @Test fun `without history read_counts there is no call and the state is Hidden`() = runBlocking {
        fake.on("GET", PURCHASES, one)
        val m = model(permissions = arrayOf("history.read_amounts"))
        assertEquals(PurchasesState.Hidden, m.state.value)
        m.load()
        assertEquals(PurchasesState.Hidden, m.state.value)
        assertEquals(0, fake.requests.size)
    }

    @Test fun `FORBIDDEN is Hidden, not a failure`() = runBlocking {
        fake.on("GET", PURCHASES, Answer.problem(403, "FORBIDDEN"))
        val m = model(trainer = true)
        m.load()
        assertEquals(PurchasesState.Hidden, m.state.value)
    }

    @Test fun `another failure is Failed with its code and the next load recovers`() = runBlocking {
        fake.on("GET", PURCHASES, Answer.problem(500, "INTERNAL"), one)
        val m = model()
        m.load()
        assertEquals(PurchasesState.Failed("INTERNAL"), m.state.value)
        m.load()
        assertTrue(m.state.value is PurchasesState.Loaded)
    }

    @Test fun `a trainer reply without amounts is carried as it is`() = runBlocking {
        fake.on(
            "GET", PURCHASES,
            SalesFixtures.history(listOf(SalesFixtures.purchase("s1", priceMinor = null)), SalesFixtures.kindTotals(2, 36, null), SalesFixtures.kindTotals(0, 0, null)),
        )
        val m = model(trainer = true)
        m.load()
        val h = (m.state.value as PurchasesState.Loaded).history
        assertEquals(null, h.sales.single().price_minor)
        assertEquals(null, h.totals.personal.total_minor)
    }

    @Test fun `a second load without a change does not read again`() = runBlocking {
        fake.on("GET", PURCHASES, one)
        val m = model()
        m.load()
        m.load()
        assertEquals(1, fake.requestsTo("GET", PURCHASES).size)
    }

    @Test fun `a change for this member reloads and one for another member does not`() = runBlocking {
        fake.on("GET", PURCHASES, one)
        val m = model()
        m.load()
        val job = launch(Dispatchers.Default) { m.watch() }
        try {
            awaitUntil { MemberChanges.subscribers.value > 0 }
            MemberChanges.changed("m2")
            MemberChanges.changed("m1")
            awaitUntil { fake.requestsTo("GET", PURCHASES).size == 2 }
            // The second event for m1 is a marker: it is read after the first, so a read for m2 could no longer be on its way.
            MemberChanges.changed("m1")
            awaitUntil { fake.requestsTo("GET", PURCHASES).size >= 3 }
        } finally {
            job.cancel()
        }
        assertEquals(3, fake.requestsTo("GET", PURCHASES).size)
    }

    @Test fun `a change announced while the page was not listening is read on the next load`() = runBlocking {
        fake.on("GET", PURCHASES, one)
        val m = model()
        m.load()
        MemberChanges.changed("m1")
        m.load()
        assertEquals(2, fake.requestsTo("GET", PURCHASES).size)
    }
}
