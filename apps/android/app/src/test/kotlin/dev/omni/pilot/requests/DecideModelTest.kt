package dev.omni.pilot.requests

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.CreditRequest
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.requests.RequestFixtures.BASE
import dev.omni.pilot.requests.RequestFixtures.json
import dev.omni.pilot.requests.RequestFixtures.row
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.ui.Feedback
import java.time.LocalDate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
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

class DecideModelTest {
    private val fake = FakeApi()
    private val today = LocalDate.of(2026, 11, 3)
    private var current: CreditRequest? = row()
    private var stale = 0
    private var keys = 0
    private val me = RequestFixtures.me(ActingRole.manager, "s1", "requests.decide_free_workout", "requests.decide_no_charge")
    private val approve = "$BASE/r1/approve"
    private val reject = "$BASE/r1/reject"
    private val withdraw = "$BASE/r1/withdraw"

    @Before fun clean() = Feedback.clear()

    private fun model(mode: DecideMode, onStale: suspend () -> Boolean = { stale++; true }) =
        DecideModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, me), appScope(), mode, { current }, onStale, { "key-${keys++}" }, today)

    private fun body(path: String, i: Int = 0): JsonObject = Json.parseToJsonElement(fake.requestsTo("POST", path)[i].body).jsonObject

    private fun ok(state: String) = Answer.ok(json(state = state, version = 2))

    @Test fun `approve sends the version as last read and the trimmed note`() = runBlocking {
        fake.on("POST", approve, ok("approved"))
        val before = RequestChanges.version.value
        val m = model(DecideMode.Approve)
        m.setNote("  ok  ")
        assertTrue(m.confirm())
        val b = body(approve)
        assertEquals("1", b["expected_version"]!!.jsonPrimitive.content)
        assertEquals("ok", b["note"]!!.jsonPrimitive.content)
        assertFalse(b.containsKey("expires_on"))
        assertTrue(RequestChanges.version.value > before)
        assertEquals(K.FEEDBACK_REQUEST_APPROVED, Feedback.message.value)
        assertEquals("manager", fake.requestsTo("POST", approve).single().headers["x-acting-role"])
    }

    @Test fun `a blank note sends none`() = runBlocking {
        fake.on("POST", approve, ok("approved"))
        val m = model(DecideMode.Approve)
        m.setNote("   ")
        m.confirm()
        assertFalse(body(approve).containsKey("note"))
    }

    @Test fun `a free workout approval with an expiry date sends expires_on`() = runBlocking {
        fake.on("POST", approve, ok("approved"))
        val m = model(DecideMode.Approve)
        assertTrue("no expiry is on by default", m.state.value.noExpiry)
        m.setExpiry(false, LocalDate.of(2026, 12, 1))
        assertTrue(m.confirm())
        assertEquals("2026-12-01", body(approve)["expires_on"]!!.jsonPrimitive.content)
    }

    @Test fun `no expiry sends no date even when one was picked`() = runBlocking {
        fake.on("POST", approve, ok("approved"))
        val m = model(DecideMode.Approve)
        m.setExpiry(false, LocalDate.of(2026, 12, 1))
        m.setExpiry(true)
        m.confirm()
        assertFalse(body(approve).containsKey("expires_on"))
    }

    @Test fun `today is a valid expiry, a past date is refused and nothing is sent`() = runBlocking {
        fake.on("POST", approve, ok("approved"))
        val m = model(DecideMode.Approve)
        m.setExpiry(false, today.minusDays(1))
        assertFalse(m.confirm())
        assertTrue(m.state.value.expiryError)
        assertEquals(0, fake.requestsTo("POST", approve).size)
        m.setExpiry(false, today)
        assertFalse("picking a date clears the red line", m.state.value.expiryError)
        assertTrue(m.confirm())
        assertEquals("2026-11-03", body(approve)["expires_on"]!!.jsonPrimitive.content)
    }

    @Test fun `a no-charge approval never sends expires_on`() = runBlocking {
        current = row(kind = "no_charge_cancel")
        fake.on("POST", approve, ok("approved"))
        val m = model(DecideMode.Approve)
        m.setExpiry(false, LocalDate.of(2026, 12, 1))
        assertTrue(m.confirm())
        assertFalse(body(approve).containsKey("expires_on"))
    }

    @Test fun `reject sends the note and announces`() = runBlocking {
        fake.on("POST", reject, ok("rejected"))
        val m = model(DecideMode.Reject)
        m.setNote("not now")
        assertTrue(m.confirm())
        val b = body(reject)
        assertEquals("not now", b["note"]!!.jsonPrimitive.content)
        assertEquals("1", b["expected_version"]!!.jsonPrimitive.content)
        assertEquals(K.FEEDBACK_REQUEST_REJECTED, Feedback.message.value)
    }

    @Test fun `withdraw sends only the version and announces`() = runBlocking {
        fake.on("POST", withdraw, ok("withdrawn"))
        val m = model(DecideMode.Withdraw)
        m.setNote("ignored")
        assertTrue(m.confirm())
        assertEquals(setOf("expected_version"), body(withdraw).keys)
        assertEquals(K.FEEDBACK_REQUEST_WITHDRAWN, Feedback.message.value)
    }

    @Test fun `submit starts the write and done rises`() = runBlocking {
        fake.on("POST", approve, ok("approved"))
        val m = model(DecideMode.Approve)
        m.submit()
        awaitUntil { m.done.value }
        assertEquals(1, fake.requestsTo("POST", approve).size)
        m.submit()
        assertEquals("a press after the write is done sends nothing", 1, fake.requestsTo("POST", approve).size)
    }

    @Test fun `REQUEST_CLOSED shows the error, closes the window, reloads and a later press sends nothing`() = runBlocking {
        fake.on("POST", approve, Answer.problem(409, "REQUEST_CLOSED"))
        val m = model(DecideMode.Approve)
        assertFalse(m.confirm())
        assertEquals("REQUEST_CLOSED", m.state.value.error)
        assertTrue(m.state.value.closed)
        assertEquals(1, stale)
        assertFalse(m.confirm())
        assertEquals(1, fake.requestsTo("POST", approve).size)
    }

    @Test fun `a request no longer open when the window opens is closed at once`() = runBlocking {
        current = row(state = "approved")
        val m = model(DecideMode.Approve)
        assertTrue(m.state.value.closed)
        assertEquals("REQUEST_CLOSED", m.state.value.error)
        assertFalse(m.confirm())
        assertEquals(0, fake.requests.size)
    }

    @Test fun `VERSION_CONFLICT reloads and the next press sends the new version under a new key`() = runBlocking {
        fake.on("POST", approve, Answer.problem(409, "VERSION_CONFLICT"), ok("approved"))
        val m = model(DecideMode.Approve) {
            stale++
            current = row(version = 2)
            true
        }
        assertFalse(m.confirm())
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        assertEquals(1, stale)
        assertFalse(m.state.value.closed)
        assertTrue(m.confirm())
        assertEquals("1", body(approve, 0)["expected_version"]!!.jsonPrimitive.content)
        assertEquals("2", body(approve, 1)["expected_version"]!!.jsonPrimitive.content)
        val sent = fake.requestsTo("POST", approve).map { it.headers["idempotency-key"] }
        assertNotEquals(sent[0], sent[1])
    }

    @Test fun `a conflict that shows the row decided meanwhile closes the window with REQUEST_CLOSED`() = runBlocking {
        fake.on("POST", approve, Answer.problem(409, "VERSION_CONFLICT"))
        val m = model(DecideMode.Approve) {
            stale++
            current = row(state = "approved", version = 2)
            true
        }
        assertFalse(m.confirm())
        assertTrue(m.state.value.closed)
        assertEquals("REQUEST_CLOSED", m.state.value.error)
        assertFalse(m.confirm())
        assertEquals(1, fake.requestsTo("POST", approve).size)
    }

    @Test fun `a dropped connection and a second press send the same body under the same key`() = runBlocking {
        fake.on("POST", approve, Answer.NetworkFailure, ok("approved"))
        val m = model(DecideMode.Approve)
        m.setNote("ok")
        assertFalse(m.confirm())
        assertEquals(K.COMMON_NETWORK_ERROR, m.state.value.error)
        assertFalse(m.state.value.closed)
        assertTrue(m.confirm())
        val sent = fake.requestsTo("POST", approve)
        assertEquals(2, sent.size)
        assertEquals(sent[0].body, sent[1].body)
        assertEquals(sent[0].headers["idempotency-key"], sent[1].headers["idempotency-key"])
        assertNull(m.state.value.error)
    }

    @Test fun `COUPLE_REQUIRED shows the error and leaves the window open`() = runBlocking {
        fake.on("POST", approve, Answer.problem(409, "COUPLE_REQUIRED"))
        val m = model(DecideMode.Approve)
        assertFalse(m.confirm())
        assertEquals("COUPLE_REQUIRED", m.state.value.error)
        assertFalse(m.state.value.closed)
        assertEquals(0, stale)
    }

    @Test fun `the two deciders race and the loser is told it is closed`() = runBlocking {
        // Review Focus 1: the winner decided first; the loser's press is answered REQUEST_CLOSED.
        fake.on("POST", approve, Answer.problem(409, "REQUEST_CLOSED"))
        val m = model(DecideMode.Approve) { stale++; current = row(state = "approved", version = 2); true }
        val press = launch(Dispatchers.Unconfined) { m.confirm() }
        press.join()
        assertTrue(m.state.value.closed)
        assertEquals("REQUEST_CLOSED", m.state.value.error)
    }
}
