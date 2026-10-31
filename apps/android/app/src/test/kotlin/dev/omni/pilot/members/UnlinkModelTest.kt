package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.ui.Feedback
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
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import dev.omni.pilot.testing.Answer as FakeAnswer

class UnlinkModelTest {
    private val fake = FakeApi()
    private val couplePath = "/branches/b1/couples/c1"
    private val unlinkPath = "/branches/b1/couples/c1/unlink"
    private var conflicts = 0

    private fun couple(version: Int) =
        """{"id":"c1","member_a":{"member_id":"m1","display_name":"Dana"},"member_b":{"member_id":"m2","display_name":"Lior"},
        |"linked_at":"2026-10-01T08:00:00.000Z","unlinked_at":null,"version":$version}""".trimMargin().replace("\n", "")

    private fun done(version: Int = 5) = FakeAnswer.ok(
        """{"couple":${couple(version)},"members":[${MemberPageFixtures.json()},${MemberPageFixtures.json(id = "m2", name = "Lior")}]}""",
    )

    private fun model(member: () -> Member = { MemberPageFixtures.member(partner = "m2" to "Lior") }) =
        UnlinkModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.me), appScope(), member, { conflicts++; true })

    private fun body(i: Int = 0): JsonObject = Json.parseToJsonElement(fake.requestsTo("POST", unlinkPath)[i].body).jsonObject

    @Test fun `reads the couple version, needs a reason, and sends both`() = runBlocking {
        fake.on("GET", couplePath, FakeAnswer.ok(couple(4)))
        fake.on("POST", unlinkPath, done())
        Feedback.clear()
        val m = model()
        // Until the version is known there is nothing to send.
        assertNull(m.state.value.version)
        assertFalse(m.confirm())
        assertTrue(fake.requestsTo("POST", unlinkPath).isEmpty())
        m.load()
        assertEquals(4, m.state.value.version)
        m.setReason("   ")
        assertFalse(m.confirm())
        assertTrue(m.state.value.reasonError)
        assertTrue(m.state.value.focusTick > 0)
        assertTrue(fake.requestsTo("POST", unlinkPath).isEmpty())
        m.setReason(" Moved away ")
        assertFalse(m.state.value.reasonError)
        assertTrue(m.confirm())
        assertEquals("Moved away", body()["reason"]!!.jsonPrimitive.content)
        assertEquals("4", body()["expected_version"]!!.jsonPrimitive.content)
        assertEquals(K.FEEDBACK_UNLINKED, Feedback.message.value)
    }

    @Test fun `a failed read of the couple shows an error and sends nothing`() = runBlocking {
        fake.on("GET", couplePath, FakeAnswer.problem(500, "INTERNAL"))
        val m = model()
        m.load()
        assertEquals(null, m.state.value.version)
        assertTrue(m.state.value.loadError != null)
        m.setReason("x")
        assertFalse(m.confirm())
        assertTrue(fake.requestsTo("POST", unlinkPath).isEmpty())
    }

    @Test fun `keeps the window open on COUPLE_HAS_FUTURE_SESSIONS`() = runBlocking {
        fake.on("GET", couplePath, FakeAnswer.ok(couple(4)))
        fake.on("POST", unlinkPath, FakeAnswer.problem(409, "COUPLE_HAS_FUTURE_SESSIONS"))
        Feedback.clear()
        val m = model()
        m.load()
        m.setReason("Moved")
        assertFalse(m.confirm())
        assertEquals("COUPLE_HAS_FUTURE_SESSIONS", m.state.value.error)
        assertEquals("Moved", m.state.value.reason)
        assertEquals(4, m.state.value.version)
        assertNull(Feedback.message.value)
        assertEquals(0, conflicts)
    }

    @Test fun `unlink conflict reloads the couple and keeps the reason`() = runBlocking {
        fake.on("GET", couplePath, FakeAnswer.ok(couple(4)), FakeAnswer.ok(couple(6)))
        fake.on("POST", unlinkPath, FakeAnswer.problem(409, "VERSION_CONFLICT"), done())
        val m = model()
        m.load()
        m.setReason("Moved")
        assertFalse(m.confirm())
        assertEquals(1, conflicts)
        assertEquals(2, fake.requestsTo("GET", couplePath).size)
        assertEquals("Moved", m.state.value.reason)
        assertEquals(6, m.state.value.version)
        assertTrue(m.confirm())
        assertEquals("4", body(0)["expected_version"]!!.jsonPrimitive.content)
        assertEquals("6", body(1)["expected_version"]!!.jsonPrimitive.content)
        assertEquals("Moved", body(1)["reason"]!!.jsonPrimitive.content)
        val keys = fake.requestsTo("POST", unlinkPath).map { it.headers["idempotency-key"] }
        assertNotEquals(keys[0], keys[1])
    }

    @Test fun `a retry after a dropped connection reuses the key, an edit makes a new one`() = runBlocking {
        fake.on("GET", couplePath, FakeAnswer.ok(couple(4)))
        fake.on("POST", unlinkPath, FakeAnswer.NetworkFailure, FakeAnswer.NetworkFailure, done())
        val m = model()
        m.load()
        m.setReason("Moved")
        m.confirm()
        m.confirm()
        m.setReason("Moved away")
        assertTrue(m.confirm())
        val keys = fake.requestsTo("POST", unlinkPath).map { it.headers["idempotency-key"] }
        assertEquals(keys[0], keys[1])
        assertNotEquals(keys[1], keys[2])
    }

    @Test fun `both partners are announced`() = runBlocking {
        fake.on("GET", couplePath, FakeAnswer.ok(couple(4)))
        fake.on("POST", unlinkPath, done())
        val heard = mutableListOf<String>()
        val job = launch(start = CoroutineStart.UNDISPATCHED) { MemberChanges.events.collect { heard += it } }
        try {
            val m = model()
            m.load()
            m.setReason("Moved")
            assertTrue(m.confirm())
            awaitUntil { heard.size >= 2 }
            assertEquals(setOf("m1", "m2"), heard.toSet())
        } finally {
            job.cancel()
        }
    }
}
