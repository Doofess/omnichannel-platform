package dev.omni.pilot.sales

import dev.omni.pilot.sales.SalesFixtures.PRICES
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class PriceListModelTest {
    private val fake = FakeApi()
    private val three = SalesFixtures.priceList(
        SalesFixtures.entry("p2", "couples", 6, 1, 70000, 3),
        SalesFixtures.entry("p1", "personal", 12, 2, 108000),
        SalesFixtures.entry("p3", "personal", 1, 1, 15000),
    )

    @Test fun `load keeps personal first, then couples, by size and level`() = runBlocking {
        fake.on("GET", PRICES, three)
        val m = PriceListModel(fake.api, SalesFixtures.receptionist(fake))
        m.load()
        assertEquals(listOf("p3", "p1", "p2"), m.state.value.prices.map { it.price_id })
        assertTrue(m.state.value.loaded)
        assertNull(m.state.value.error)
        assertEquals("receptionist", fake.requestsTo("GET", PRICES).single().headers["x-acting-role"])
    }

    @Test fun `a role without price list permission makes no call`() = runBlocking {
        val m = PriceListModel(fake.api, dev.omni.pilot.appointments.ActingContext(fake.api, "b1", dev.omni.pilot.api.ActingRole.trainer,
            dev.omni.pilot.appointments.member.MemberFixtures.meAllowing(dev.omni.pilot.api.ActingRole.trainer, "history.read_counts")))
        m.load()
        assertEquals(0, fake.requests.size)
        assertTrue(m.state.value.loaded)
        assertTrue(m.state.value.prices.isEmpty())
    }

    @Test fun `a failed read keeps the rows and sets the error, a good one clears it`() = runBlocking {
        fake.on("GET", PRICES, three, Answer.problem(500, "INTERNAL"), three)
        val m = PriceListModel(fake.api, SalesFixtures.chainAdmin(fake))
        m.load()
        m.load()
        assertEquals(3, m.state.value.prices.size)
        assertEquals("INTERNAL", m.state.value.error)
        m.load()
        assertNull(m.state.value.error)
    }

    @Test fun `reload returns the fresh sorted list and throws when the read fails`() = runBlocking {
        fake.on("GET", PRICES, three, Answer.problem(500, "INTERNAL"))
        val m = PriceListModel(fake.api, SalesFixtures.chainAdmin(fake))
        assertEquals(listOf("p3", "p1", "p2"), m.reload().map { it.price_id })
        try {
            m.reload()
            fail("a failed read must reach the caller")
        } catch (_: Exception) {
        }
        assertEquals("the rows of the last good read stay", 3, m.state.value.prices.size)
    }

    @Test fun `a window made by the list reads the list through reload and the live rows for the taken check`() = runBlocking {
        fake.on("GET", PRICES, three)
        val m = PriceListModel(fake.api, SalesFixtures.chainAdmin(fake))
        m.load()
        val w = m.window(PriceMode.Add, null, appScope())
        w.setKind("personal")
        w.setSize(12)
        w.setLevel(2)
        assertTrue(w.state.value.taken)
        w.setLevel(3)
        assertFalse(w.state.value.taken)
    }
}
