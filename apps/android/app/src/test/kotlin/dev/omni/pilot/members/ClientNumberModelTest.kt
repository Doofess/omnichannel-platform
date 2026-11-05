package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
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
import org.junit.Before
import org.junit.Test

/** The client-number window's model (plan 38, Task 5; port of the desktop `ClientNumberDialog`). */
class ClientNumberModelTest {
    private val fake = FakeApi()
    private val path = "/branches/b1/members/m1/client-number"
    private var keys = 0
    private var reloads = 0
    private var current: Member? = MemberPageFixtures.member(clientNumber = "1234", version = 3)

    @Before fun clean() = Feedback.clear()

    private fun saved(number: String, version: Int = 4) = Answer.ok(MemberPageFixtures.json(clientNumber = number, version = version))

    private fun model(onConflict: suspend () -> Boolean = { reloads++; true }) = ClientNumberModel(
        fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(),
        { current }, onConflict, { "key-${keys++}" },
    )

    private fun body(i: Int = 0): JsonObject = Json.parseToJsonElement(fake.requestsTo("PATCH", path)[i].body).jsonObject

    private fun key(i: Int) = fake.requestsTo("PATCH", path)[i].headers["idempotency-key"]

    @Test fun `it sends client_number, the trimmed reason and expected_member_version`() = runBlocking {
        fake.on("PATCH", path, saved("56789"))
        val m = model()
        m.setNumber("56789")
        m.setReason("  typo at the desk  ")
        assertTrue(m.confirm())
        assertEquals("56789", body()["client_number"]!!.jsonPrimitive.content)
        assertEquals("typo at the desk", body()["reason"]!!.jsonPrimitive.content)
        assertEquals("3", body()["expected_member_version"]!!.jsonPrimitive.content)
    }

    @Test fun `the number keeps digits only, at most five`() {
        val m = model()
        m.setNumber("12a-3 456789")
        assertEquals("12345", m.state.value.number)
    }

    @Test fun `the current number shows sameClientNumber and sends nothing`() = runBlocking {
        fake.on("PATCH", path, saved("1234"))
        val m = model()
        m.setNumber("1234")
        m.setReason("x")
        assertFalse(m.confirm())
        assertEquals(K.MEMBER_ADMIN_SAME_CLIENT_NUMBER, m.state.value.numberError)
        assertTrue(fake.requestsTo("PATCH", path).isEmpty())
        m.setNumber("12345")
        assertNull(m.state.value.numberError)
    }

    @Test fun `three digits marks the field and sends nothing`() = runBlocking {
        fake.on("PATCH", path, saved("123"))
        val m = model()
        m.setNumber("123")
        m.setReason("x")
        assertFalse(m.confirm())
        assertEquals(K.MEMBER_ADMIN_CLIENT_NUMBER_HINT, m.state.value.numberError)
        assertTrue(fake.requestsTo("PATCH", path).isEmpty())
    }

    @Test fun `a blank reason sends nothing and marks the field`() = runBlocking {
        fake.on("PATCH", path, saved("56789"))
        val m = model()
        m.setNumber("56789")
        assertFalse(m.confirm())
        assertTrue(m.state.value.reasonError)
        assertNull(m.state.value.numberError)
        assertTrue(fake.requestsTo("PATCH", path).isEmpty())
    }

    @Test fun `CLIENT_NUMBER_TAKEN marks the field and keeps the reason`() = runBlocking {
        fake.on("PATCH", path, Answer.problem(409, "CLIENT_NUMBER_TAKEN"))
        val m = model()
        m.setNumber("56789")
        m.setReason("typo")
        assertFalse(m.confirm())
        assertEquals("CLIENT_NUMBER_TAKEN", m.state.value.numberError)
        assertEquals("typo", m.state.value.reason)
        assertEquals("56789", m.state.value.number)
        assertNull("the field carries it, not the banner", m.state.value.error)
        m.setNumber("56780")
        assertNull(m.state.value.numberError)
    }

    @Test fun `a VERSION_CONFLICT reloads, keeps the input and sends the new version under a new key`() = runBlocking {
        fake.on("PATCH", path, Answer.problem(409, "VERSION_CONFLICT"), saved("56789", version = 7))
        val m = model { reloads++; current = MemberPageFixtures.member(clientNumber = "1234", version = 6); true }
        m.setNumber("56789")
        m.setReason("typo")
        assertFalse(m.confirm())
        assertEquals(1, reloads)
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        assertEquals("typo", m.state.value.reason)
        assertTrue(m.confirm())
        assertEquals("6", body(1)["expected_member_version"]!!.jsonPrimitive.content)
        assertNotEquals(key(0), key(1))
    }

    @Test fun `a conflict announces the member so the list reads again`() = runBlocking {
        fake.on("PATCH", path, Answer.problem(409, "VERSION_CONFLICT"))
        val heard = mutableListOf<String>()
        val job = launch(start = CoroutineStart.UNDISPATCHED) { MemberChanges.events.collect { heard += it } }
        try {
            val m = model()
            m.setNumber("56789")
            m.setReason("typo")
            assertFalse(m.confirm())
            awaitUntil { heard.isNotEmpty() }
            assertTrue("m1" in heard)
        } finally {
            job.cancel()
        }
    }

    @Test fun `success shows the note, announces the member and a later press sends nothing`() = runBlocking {
        fake.on("PATCH", path, saved("56789"))
        val heard = mutableListOf<String>()
        val job = launch(start = CoroutineStart.UNDISPATCHED) { MemberChanges.events.collect { heard += it } }
        try {
            val m = model()
            m.setNumber("56789")
            m.setReason("typo")
            m.submit()
            awaitUntil { m.done.value && heard.isNotEmpty() }
            assertEquals(K.FEEDBACK_CLIENT_NUMBER, Feedback.message.value)
            assertTrue("m1" in heard)
            m.submit()
            assertFalse(m.confirm())
            assertEquals(1, fake.requestsTo("PATCH", path).size)
        } finally {
            job.cancel()
        }
    }

    @Test fun `the window is gone once the page no longer has the member`() {
        val m = model()
        assertFalse(m.gone)
        current = null
        assertTrue(m.gone)
    }
}
