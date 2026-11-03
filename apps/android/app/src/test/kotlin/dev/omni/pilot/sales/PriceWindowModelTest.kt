package dev.omni.pilot.sales

import dev.omni.pilot.api.model.PriceEntry
import dev.omni.pilot.api.model.PriceEntryKind
import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.sales.SalesFixtures.PRICES
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.ui.Feedback
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Port, case for case, of the desktop `prices.test.tsx` windows (plan 35, Task 4) at model level. */
class PriceWindowModelTest {
    private val fake = FakeApi()
    private val acting = SalesFixtures.chainAdmin(fake)
    private var keys = 0

    private fun e(id: String, kind: String, size: Int, level: Int, minor: Int, version: Int = 1) =
        PriceEntry(id, PriceEntryKind(kind), size, level, minor, version)

    private val p1 = e("p1", "personal", 12, 2, 108000)
    private var list = listOf(p1, e("p3", "personal", 1, 1, 15000), e("p2", "couples", 6, 1, 70000, 3))
    private var stale = 0

    @Before fun clean() = Feedback.clear()

    private fun model(mode: PriceMode, entry: PriceEntry? = p1, onStale: suspend () -> List<PriceEntry> = { stale++; list }) =
        PriceWindowModel(fake.api, acting, appScope(), mode, { entry }, { list }, onStale, { "key-${keys++}" })

    private fun body(path: String, method: String = "POST", i: Int = 0): JsonObject =
        Json.parseToJsonElement(fake.requestsTo(method, path)[i].body).jsonObject

    private fun keyOf(method: String, path: String, i: Int) = fake.requestsTo(method, path)[i].headers["idempotency-key"]

    /** Presses Confirm and waits for the press to finish. */
    private suspend fun PriceWindowModel.press() {
        confirm()
        awaitUntil { !state.value.busy }
    }

    private val one = "$PRICES/p1"
    private val retire = "$PRICES/p1/retire"

    // ---- opening ----

    @Test fun `add opens on personal, pack of 1, level 1 with a blank price and nothing confirming`() {
        val s = model(PriceMode.Add, null).state.value
        assertEquals("personal", s.kind)
        assertEquals(1, s.size)
        assertEquals(1, s.level)
        assertEquals("", s.price)
        assertFalse(s.confirming)
        assertFalse(s.closed)
    }

    @Test fun `change starts with a blank price field and the row as last read`() {
        val s = model(PriceMode.Change).state.value
        assertEquals("", s.price)
        assertEquals(p1, s.entry)
    }

    @Test fun `change for an entry that is no longer there opens closed and sends nothing`() = runBlocking {
        val m = model(PriceMode.Change, null)
        assertTrue(m.state.value.closed)
        assertEquals("PRICE_RETIRED", m.state.value.error)
        m.setPrice("1200")
        m.setReason("why")
        m.next()
        m.press()
        assertEquals(0, fake.requests.size)
    }

    // ---- change ----

    @Test fun `change refuses abc and a blank reason, with no request`() = runBlocking {
        val m = model(PriceMode.Change)
        m.setPrice("abc")
        m.setReason("Annual review")
        m.next()
        assertTrue(m.state.value.priceError)
        assertFalse(m.state.value.confirming)
        m.setPrice("1,200")
        assertFalse("typing clears the red line", m.state.value.priceError)
        m.setReason("   ")
        m.next()
        assertTrue(m.state.value.reasonError)
        assertFalse(m.state.value.priceError)
        assertFalse(m.state.value.confirming)
        m.setPrice("1000000.01")
        m.setReason("ok")
        m.next()
        assertTrue(m.state.value.priceError)
        assertEquals(0, fake.requests.size)
    }

    @Test fun `Confirm sends the body, announces the change, reads the list again and closes`() = runBlocking {
        fake.on("PATCH", one, Answer.ok(SalesFixtures.entry("p1", "personal", 12, 2, 120000, 2)))
        val m = model(PriceMode.Change)
        m.setPrice("1,200")
        m.setReason("  Annual review ")
        m.next()
        assertTrue(m.state.value.confirming)
        assertEquals("nothing is sent before Confirm", 0, fake.requests.size)
        m.press()
        val b = body(one, "PATCH")
        assertEquals("120000", b["price_minor"]!!.jsonPrimitive.content)
        assertEquals("Annual review", b["reason"]!!.jsonPrimitive.content)
        assertEquals("1", b["expected_version"]!!.jsonPrimitive.content)
        assertEquals("chain_admin", fake.requestsTo("PATCH", one).single().headers["x-acting-role"])
        assertEquals(K.FEEDBACK_PRICE_CHANGED, Feedback.message.value)
        assertEquals(K.FEEDBACK_PRICE_CHANGED, m.state.value.done)
        assertEquals("the list is read again", 1, stale)
        m.confirm()
        assertEquals("a press after the write is done sends nothing", 1, fake.requestsTo("PATCH", one).size)
    }

    @Test fun `on VERSION_CONFLICT the window shows the winner as old and the next Confirm sends the new version under a new key`() = runBlocking {
        fake.on("PATCH", one, Answer.problem(409, "VERSION_CONFLICT"), Answer.ok(SalesFixtures.entry("p1", "personal", 12, 2, 120000, 3)))
        val winner = e("p1", "personal", 12, 2, 110000, 2)
        val m = model(PriceMode.Change) { stale++; list = listOf(winner); list }
        m.setPrice("1200")
        m.setReason("Annual review")
        m.next()
        m.press()
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        assertEquals(1, stale)
        assertEquals("the old price is now the winner's", winner, m.state.value.entry)
        assertTrue("it stays on the confirmation", m.state.value.confirming)
        assertFalse(m.state.value.closed)
        m.press()
        assertEquals(2, fake.requestsTo("PATCH", one).size)
        assertEquals("1", body(one, "PATCH", 0)["expected_version"]!!.jsonPrimitive.content)
        assertEquals("2", body(one, "PATCH", 1)["expected_version"]!!.jsonPrimitive.content)
        assertEquals("120000", body(one, "PATCH", 1)["price_minor"]!!.jsonPrimitive.content)
        assertNotEquals(keyOf("PATCH", one, 0), keyOf("PATCH", one, 1))
    }

    @Test fun `on VERSION_CONFLICT with the entry gone Confirm turns off and shows PRICE_RETIRED`() = runBlocking {
        fake.on("PATCH", one, Answer.problem(409, "VERSION_CONFLICT"))
        val m = model(PriceMode.Change) { stale++; list = list.filter { it.price_id != "p1" }; list }
        m.setPrice("1200")
        m.setReason("r")
        m.next()
        m.press()
        assertTrue(m.state.value.closed)
        assertEquals("PRICE_RETIRED", m.state.value.error)
        m.press()
        assertEquals(1, fake.requestsTo("PATCH", one).size)
    }

    // ---- retire ----

    @Test fun `retire asks for a reason only, then sends reason and version`() = runBlocking {
        fake.on("POST", retire, Answer.ok(SalesFixtures.entry("p1", "personal", 12, 2, 108000, 2)))
        val m = model(PriceMode.Retire)
        m.next()
        assertTrue(m.state.value.reasonError)
        assertFalse("retire has no price field to refuse", m.state.value.priceError)
        assertFalse(m.state.value.confirming)
        m.setReason("Discontinued")
        assertFalse(m.state.value.reasonError)
        m.next()
        assertTrue(m.state.value.confirming)
        m.press()
        val b = body(retire)
        assertEquals(setOf("reason", "expected_version"), b.keys)
        assertEquals("Discontinued", b["reason"]!!.jsonPrimitive.content)
        assertEquals("1", b["expected_version"]!!.jsonPrimitive.content)
        assertEquals(K.FEEDBACK_PRICE_RETIRED, Feedback.message.value)
        assertEquals(1, stale)
    }

    @Test fun `PRICE_RETIRED turns Confirm off and reloads the list`() = runBlocking {
        fake.on("POST", retire, Answer.problem(409, "PRICE_RETIRED"))
        val m = model(PriceMode.Retire)
        m.setReason("Discontinued")
        m.next()
        m.press()
        assertEquals("PRICE_RETIRED", m.state.value.error)
        assertTrue(m.state.value.closed)
        assertEquals(1, stale)
        m.press()
        assertEquals(1, fake.requestsTo("POST", retire).size)
    }

    @Test fun `NOT_FOUND is handled as a removed entry`() = runBlocking {
        fake.on("POST", retire, Answer.problem(404, "NOT_FOUND"))
        val m = model(PriceMode.Retire)
        m.setReason("Discontinued")
        m.next()
        m.press()
        assertTrue(m.state.value.closed)
        assertEquals(1, stale)
    }

    // ---- add ----

    @Test fun `a live triple is taken and keeps Continue off, a free one clears it`() {
        val m = model(PriceMode.Add, null)
        m.setKind("personal")
        m.setSize(12)
        m.setLevel(2) // p1 is live
        assertTrue(m.state.value.taken)
        m.setReason("New offer")
        m.setPrice("2500")
        m.next()
        assertFalse(m.state.value.confirming)
        assertEquals(0, fake.requests.size)
        m.setLevel(3)
        assertFalse(m.state.value.taken)
        m.next()
        assertTrue(m.state.value.confirming)
    }

    @Test fun `only the offered kinds, sizes and levels can be picked`() {
        val m = model(PriceMode.Add, null)
        m.setKind("trio")
        m.setSize(7)
        m.setLevel(10)
        m.setLevel(0)
        assertEquals("personal", m.state.value.kind)
        assertEquals(1, m.state.value.size)
        assertEquals(1, m.state.value.level)
        m.setSize(48)
        m.setLevel(9)
        m.setKind("couples")
        assertEquals(Triple("couples", 48, 9), m.state.value.let { Triple(it.kind, it.size, it.level) })
    }

    private fun filledAdd(): PriceWindowModel {
        val m = model(PriceMode.Add, null)
        m.setKind("couples")
        m.setSize(12)
        m.setLevel(3)
        m.setPrice("2500")
        m.setReason("New offer")
        m.next()
        return m
    }

    @Test fun `Confirm sends kind, size, level, price and reason, then announces the entry`() = runBlocking {
        fake.on("POST", PRICES, Answer.ok(SalesFixtures.entry("p9", "couples", 12, 3, 250000)))
        val m = filledAdd()
        assertTrue(m.state.value.confirming)
        m.press()
        val b = body(PRICES)
        assertEquals("couples", b["kind"]!!.jsonPrimitive.content)
        assertEquals("a number, not a string", false, b["size"]!!.jsonPrimitive.isString)
        assertEquals("12", b["size"]!!.jsonPrimitive.content)
        assertEquals("3", b["level"]!!.jsonPrimitive.content)
        assertEquals("250000", b["price_minor"]!!.jsonPrimitive.content)
        assertEquals("New offer", b["reason"]!!.jsonPrimitive.content)
        assertEquals(K.FEEDBACK_PRICE_ADDED, Feedback.message.value)
        assertEquals(K.FEEDBACK_PRICE_ADDED, m.state.value.done)
        assertEquals(1, stale)
    }

    @Test fun `PRICE_TAKEN returns to the form with the error and the hint`() = runBlocking {
        fake.on("POST", PRICES, Answer.problem(409, "PRICE_TAKEN"))
        val m = model(PriceMode.Add, null) {
            stale++
            list = list + e("p9", "couples", 12, 3, 250000)
            list
        }
        m.setKind("couples")
        m.setSize(12)
        m.setLevel(3)
        m.setPrice("2500")
        m.setReason("New offer")
        m.next()
        m.press()
        assertEquals("PRICE_TAKEN", m.state.value.error)
        assertFalse("back on the form", m.state.value.confirming)
        assertTrue(m.state.value.taken)
        assertEquals(1, stale)
        m.next()
        assertFalse(m.state.value.confirming)
        assertEquals(1, fake.requestsTo("POST", PRICES).size)
    }

    @Test fun `a dropped connection and a second press send the same key and the same body`() = runBlocking {
        fake.on("POST", PRICES, Answer.NetworkFailure, Answer.ok(SalesFixtures.entry("p9", "couples", 12, 3, 250000)))
        val m = filledAdd()
        m.press()
        assertEquals(K.COMMON_NETWORK_ERROR, m.state.value.error)
        assertTrue("it stays on the confirmation", m.state.value.confirming)
        assertNull(m.state.value.done)
        m.press()
        val sent = fake.requestsTo("POST", PRICES)
        assertEquals(2, sent.size)
        assertEquals(sent[0].body, sent[1].body)
        assertEquals(keyOf("POST", PRICES, 0), keyOf("POST", PRICES, 1))
        assertEquals(K.FEEDBACK_PRICE_ADDED, m.state.value.done)
    }

    @Test fun `an edit after a dropped connection is a new intent under a new key`() = runBlocking {
        fake.on("POST", PRICES, Answer.NetworkFailure, Answer.ok(SalesFixtures.entry("p9", "couples", 12, 3, 260000)))
        val m = filledAdd()
        m.press()
        m.back()
        assertFalse(m.state.value.confirming)
        m.setPrice("2600")
        m.next()
        m.press()
        assertNotEquals(keyOf("POST", PRICES, 0), keyOf("POST", PRICES, 1))
        assertEquals("260000", body(PRICES, "POST", 1)["price_minor"]!!.jsonPrimitive.content)
    }

    @Test fun `back leaves the confirmation without clearing the input`() {
        val m = filledAdd()
        m.back()
        assertFalse(m.state.value.confirming)
        assertEquals("2500", m.state.value.price)
        assertEquals("New offer", m.state.value.reason)
    }
}
