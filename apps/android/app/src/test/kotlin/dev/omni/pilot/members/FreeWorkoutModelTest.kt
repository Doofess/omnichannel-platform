package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.requests.RequestFixtures
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.ui.Feedback
import java.time.LocalDate
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class FreeWorkoutModelTest {
    private val fake = FakeApi()
    private val give = "/branches/b1/members/m1/free-workouts"
    private val ask = "/branches/b1/members/m1/free-workout-requests"
    private val today = LocalDate.of(2026, 11, 3)
    private var conflicts = 0
    private var current: Member = MemberPageFixtures.member(partner = "m2" to "Lior", version = 4)

    @Before fun clean() = Feedback.clear()

    private fun gave() = Answer.ok("""{"package":${MemberPageFixtures.packageJson()},"member":${MemberPageFixtures.json()}}""")

    private fun model(manager: Boolean = true, onConflict: suspend () -> Boolean = { conflicts++; true }): FreeWorkoutModel {
        val role = if (manager) ActingRole.manager else ActingRole.trainer
        val me = MemberFixtures.meAllowing(role, if (manager) "credits.grant_free_workout" else "credits.request_free_workout")
        return FreeWorkoutModel(fake.api, ActingContext(fake.api, "b1", role, me), appScope(), { current }, onConflict, today = today)
    }

    private fun body(path: String, i: Int = 0): JsonObject = Json.parseToJsonElement(fake.requestsTo("POST", path)[i].body).jsonObject

    private fun key(path: String, i: Int) = fake.requestsTo("POST", path)[i].headers["idempotency-key"]

    @Test fun `gives follows the grant permission`() {
        assertTrue(model(manager = true).gives)
        assertFalse(model(manager = false).gives)
    }

    @Test fun `couples can be chosen only while the member has a partner`() {
        val m = model()
        m.setKind("couples")
        assertEquals("couples", m.state.value.kind)
        current = MemberPageFixtures.member(partner = null)
        m.setKind("personal")
        m.setKind("couples")
        assertEquals("personal", m.state.value.kind)
        assertFalse(m.canCouples)
    }

    @Test fun `a blank reason shows the line and sends nothing`() {
        val m = model()
        m.submit()
        assertTrue(m.state.value.reasonError)
        assertFalse(m.state.value.confirming)
        m.setReason("   ")
        m.submit()
        assertTrue(m.state.value.reasonError)
        m.confirm()
        assertTrue(fake.requestsTo("POST", give).isEmpty())
        m.setReason("birthday")
        assertFalse(m.state.value.reasonError)
    }

    @Test fun `a giver submit opens the confirmation and sends nothing, confirm sends the version`() = runBlocking {
        fake.on("POST", give, gave())
        val m = model()
        m.setReason("  birthday  ")
        m.submit()
        assertTrue(m.state.value.confirming)
        assertTrue(fake.requestsTo("POST", give).isEmpty())
        m.confirm()
        awaitUntil { m.done.value }
        val b = body(give)
        assertEquals("personal", b["kind"]!!.jsonPrimitive.content)
        assertEquals("birthday", b["reason"]!!.jsonPrimitive.content)
        assertEquals("4", b["expected_member_version"]!!.jsonPrimitive.content)
        assertFalse(b.containsKey("expires_on"))
    }

    @Test fun `an expiry is sent when set, a past one is refused`() = runBlocking {
        fake.on("POST", give, gave())
        val m = model()
        m.setReason("gift")
        m.setExpiry(LocalDate.of(2026, 11, 2))
        m.submit()
        assertTrue(m.state.value.expiryError)
        assertFalse(m.state.value.confirming)
        m.setExpiry(LocalDate.of(2026, 12, 3))
        assertFalse(m.state.value.noExpiry)
        m.submit()
        m.confirm()
        awaitUntil { m.done.value }
        assertEquals("2026-12-03", body(give)["expires_on"]!!.jsonPrimitive.content)
    }

    @Test fun `success shows the note, announces the member and closes`() = runBlocking {
        fake.on("POST", give, gave())
        val heard = mutableListOf<String>()
        val job = launch(start = CoroutineStart.UNDISPATCHED) { MemberChanges.events.collect { heard += it } }
        try {
            val m = model()
            m.setKind("couples")
            m.setReason("gift")
            m.submit()
            m.confirm()
            awaitUntil { m.done.value && heard.isNotEmpty() }
            assertEquals("couples", body(give)["kind"]!!.jsonPrimitive.content)
            assertEquals(K.FEEDBACK_FREE_GIVEN, Feedback.message.value)
            assertTrue("m1" in heard)
        } finally {
            job.cancel()
        }
    }

    @Test fun `COUPLE_REQUIRED keeps the error, reloads and falls back to personal`() = runBlocking {
        fake.on("POST", give, Answer.problem(409, "COUPLE_REQUIRED"))
        val m = model(onConflict = { conflicts++; current = MemberPageFixtures.member(partner = null, version = 5); true })
        m.setKind("couples")
        m.setReason("gift")
        m.submit()
        m.confirm()
        awaitUntil { m.state.value.error != null && !m.state.value.busy }
        assertEquals(1, conflicts)
        assertEquals("COUPLE_REQUIRED", m.state.value.error)
        assertEquals("personal", m.state.value.kind)
        assertFalse(m.done.value)
        // The kind changed under the person: the confirmation is asked again for what will now be sent.
        assertFalse(m.state.value.confirming)
        assertEquals("gift", m.state.value.reason)
    }

    @Test fun `VERSION_CONFLICT reloads, keeps the input and sends the new version with a new key`() = runBlocking {
        fake.on("POST", give, Answer.problem(409, "VERSION_CONFLICT"), gave())
        val m = model(onConflict = { conflicts++; current = MemberPageFixtures.member(partner = "m2" to "Lior", version = 6); true })
        m.setReason("gift")
        m.submit()
        m.confirm()
        awaitUntil { conflicts == 1 && !m.state.value.busy }
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        assertEquals("gift", m.state.value.reason)
        m.confirm()
        awaitUntil { m.done.value }
        assertEquals("6", body(give, 1)["expected_member_version"]!!.jsonPrimitive.content)
        assertNotEquals(key(give, 0), key(give, 1))
    }

    @Test fun `an asker sends the request at once, with no confirmation`() = runBlocking {
        fake.on("POST", ask, Answer.ok(RequestFixtures.json()))
        val m = model(manager = false)
        m.setKind("couples")
        m.setReason(" birthday ")
        m.submit()
        awaitUntil { m.done.value }
        assertFalse(m.state.value.confirming)
        val b = body(ask)
        assertEquals(setOf("kind", "reason"), b.keys)
        assertEquals("couples", b["kind"]!!.jsonPrimitive.content)
        assertEquals("birthday", b["reason"]!!.jsonPrimitive.content)
        assertEquals(K.FEEDBACK_REQUEST_SENT, Feedback.message.value)
        assertTrue(fake.requestsTo("POST", give).isEmpty())
    }

    @Test fun `a dropped connection then another press reuses the key`() = runBlocking {
        fake.on("POST", give, Answer.NetworkFailure, gave())
        val m = model()
        m.setReason("gift")
        m.submit()
        m.confirm()
        awaitUntil { m.state.value.error != null && !m.state.value.busy }
        m.confirm()
        awaitUntil { m.done.value }
        assertEquals(2, fake.requestsTo("POST", give).size)
        assertEquals(key(give, 0), key(give, 1))
        assertEquals(body(give, 0), body(give, 1))
    }

    @Test fun `an asker's dropped connection reuses the key too`() = runBlocking {
        fake.on("POST", ask, Answer.NetworkFailure, Answer.ok(RequestFixtures.json()))
        val m = model(manager = false)
        m.setReason("gift")
        m.submit()
        awaitUntil { m.state.value.error != null && !m.state.value.busy }
        m.submit()
        awaitUntil { m.done.value }
        assertEquals(key(ask, 0), key(ask, 1))
    }
}
