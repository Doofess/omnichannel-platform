package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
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

class ReassignModelTest {
    private val fake = FakeApi()
    private val path = "/branches/b1/members/m1/trainer-assignments"
    private var conflicts = 0

    private fun provider(id: String, name: String, kind: String = "trainer", enabled: Boolean = true) = OmniJson.json.decodeFromString(
        Provider.serializer(),
        """{"id":"$id","display_name":"$name","provider_profiles":[{"id":"pp$id","branch_id":"b1","kind":"$kind","enabled":$enabled}]}""",
    )

    private val all = listOf(
        provider("s1", "Noa"), provider("s2", "Ron"), provider("s3", "Off", enabled = false), provider("s4", "Gal", kind = "consultant"),
    )

    private fun done(member: String = MemberPageFixtures.json(trainer = "s2")) = FakeAnswer.ok(
        """{"assignment":{"id":"a1","member_id":"m1","trainer_staff_id":"s2","trainer_display_name":"Ron","valid_from":"2026-10-30","valid_until":null,"reason":"x"},"member":$member}""",
    )

    private fun model(member: () -> Member = { MemberPageFixtures.member() }) =
        ReassignModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.me), appScope(), member, all, { conflicts++; true })

    private fun body(i: Int = 0): JsonObject = Json.parseToJsonElement(fake.requestsTo("POST", path)[i].body).jsonObject

    private fun key(i: Int) = fake.requestsTo("POST", path)[i].headers["idempotency-key"]

    @Test fun `lists enabled trainers except the current one`() {
        assertEquals(listOf("s2"), model().trainers.map { it.id })
    }

    @Test fun `needs a trainer and a reason, then sends the version`() = runBlocking {
        fake.on("POST", path, done())
        val m = model()
        assertNull(m.confirm())
        assertTrue(m.state.value.pickError)
        assertTrue(m.state.value.reasonError)
        m.pick("s2")
        m.setReason("   ")
        assertNull(m.confirm())
        assertTrue(m.state.value.reasonError)
        assertFalse(m.state.value.pickError)
        assertTrue(fake.requestsTo("POST", path).isEmpty())
        m.setReason(" Moved ")
        assertEquals("Ron", m.confirm())
        assertEquals("s2", body()["trainer_staff_id"]!!.jsonPrimitive.content)
        assertEquals("1", body()["expected_member_version"]!!.jsonPrimitive.content)
        assertEquals("Moved", body()["reason"]!!.jsonPrimitive.content)
    }

    @Test fun `version conflict reloads the member and the next press sends the new version`() = runBlocking {
        var version = 3
        fake.on("POST", path, FakeAnswer.problem(409, "VERSION_CONFLICT"), done())
        val m = model { MemberPageFixtures.member(version = version) }
        m.pick("s2")
        m.setReason("Moved")
        assertNull(m.confirm())
        assertEquals(1, conflicts)
        assertEquals("3", body(0)["expected_member_version"]!!.jsonPrimitive.content)
        assertEquals("s2", m.state.value.picked)
        assertEquals("Moved", m.state.value.reason)
        version = 4
        assertEquals("Ron", m.confirm())
        assertEquals("4", body(1)["expected_member_version"]!!.jsonPrimitive.content)
        assertNotEquals(key(0), key(1))
    }

    @Test fun `a pick that goes stale after a reload is cleared and sends nothing`() = runBlocking {
        fake.on("POST", path, done())
        var trainer: String? = "s1"
        val m = model { MemberPageFixtures.member(trainer = trainer) }
        m.pick("s2")
        m.setReason("Moved")
        // A reload shows s2 as the current trainer, so s2 is no longer on offer.
        trainer = "s2"
        assertNull(m.confirm())
        assertNull(m.state.value.picked)
        assertTrue(m.state.value.pickError)
        assertTrue(fake.requestsTo("POST", path).isEmpty())
    }

    @Test fun `a retried reassign reuses its key`() = runBlocking {
        fake.on("POST", path, FakeAnswer.NetworkFailure, done())
        val m = model()
        m.pick("s2")
        m.setReason("Moved")
        assertNull(m.confirm())
        assertEquals("Ron", m.confirm())
        assertEquals(key(0), key(1))
    }

    @Test fun `reassigning a linked member refreshes the partner page`() = runBlocking {
        fake.on("POST", path, done())
        val heard = mutableListOf<String>()
        val job = launch(start = CoroutineStart.UNDISPATCHED) { MemberChanges.events.collect { heard += it } }
        try {
            val m = model { MemberPageFixtures.member(partner = "m2" to "Lior") }
            m.pick("s2")
            m.setReason("Moved")
            assertEquals("Ron", m.confirm())
            awaitUntil { heard.size >= 2 }
            assertEquals(setOf("m1", "m2"), heard.toSet())
        } finally {
            job.cancel()
        }
    }

    @Test fun `after a dropped connection a changed reason or a changed pick makes a new key and sends the new input`() = runBlocking {
        fake.on("POST", path, FakeAnswer.NetworkFailure, FakeAnswer.NetworkFailure, FakeAnswer.NetworkFailure, done())
        val m = model { MemberPageFixtures.member(trainer = "s9") }
        m.pick("s1")
        m.setReason("Moved")
        assertNull(m.confirm())
        m.setReason("Moved, with a reason")
        assertNull(m.confirm())
        m.pick("s2")
        assertNull(m.confirm())
        // A retry with no edit between keeps the key.
        assertEquals("Ron", m.confirm())
        assertNotEquals(key(0), key(1))
        assertEquals("the new reason went out", "Moved, with a reason", body(1)["reason"]!!.jsonPrimitive.content)
        assertNotEquals(key(1), key(2))
        assertEquals("s2", body(2)["trainer_staff_id"]!!.jsonPrimitive.content)
        assertEquals(key(2), key(3))
    }
}
