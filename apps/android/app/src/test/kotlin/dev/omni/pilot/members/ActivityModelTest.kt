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
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** The activity window's model (plan 38, Task 5; port of the desktop `ActivityDialog`). */
class ActivityModelTest {
    private val fake = FakeApi()
    private val path = "/branches/b1/members/m1/activity"
    private var keys = 0
    private var reloads = 0
    private var current: Member? = MemberPageFixtures.member(active = true, version = 3)

    @Before fun clean() = Feedback.clear()

    private fun answer(active: Boolean, version: Int) = Answer.ok(MemberPageFixtures.json(active = active, version = version))

    private fun model(onConflict: suspend () -> Boolean = { reloads++; true }) = ActivityModel(
        fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(),
        { current }, onConflict, { "key-${keys++}" },
    )

    private fun body(i: Int = 0): JsonObject = Json.parseToJsonElement(fake.requestsTo("POST", path)[i].body).jsonObject

    private fun key(i: Int) = fake.requestsTo("POST", path)[i].headers["idempotency-key"]

    @Test fun `it sends the opposite of the current state with the member's version and the trimmed reason`() = runBlocking {
        fake.on("POST", path, answer(active = false, version = 4))
        val m = model()
        assertFalse(m.activating)
        m.setReason("  left the gym  ")
        assertTrue(m.confirm())
        assertEquals("false", body()["active"]!!.jsonPrimitive.content)
        assertEquals("3", body()["expected_version"]!!.jsonPrimitive.content)
        assertEquals("left the gym", body()["reason"]!!.jsonPrimitive.content)
    }

    @Test fun `an inactive member is activated`() = runBlocking {
        current = MemberPageFixtures.member(active = false, version = 8)
        fake.on("POST", path, answer(active = true, version = 9))
        val m = model()
        assertTrue(m.activating)
        m.setReason("paid")
        assertTrue(m.confirm())
        assertEquals("true", body()["active"]!!.jsonPrimitive.content)
        assertEquals("8", body()["expected_version"]!!.jsonPrimitive.content)
    }

    @Test fun `a blank reason sends nothing and marks the field`() = runBlocking {
        fake.on("POST", path, answer(active = false, version = 4))
        val m = model()
        assertFalse(m.confirm())
        assertTrue(m.state.value.reasonError)
        m.setReason("   ")
        assertFalse(m.confirm())
        assertTrue(fake.requestsTo("POST", path).isEmpty())
        m.setReason("ok")
        assertFalse(m.state.value.reasonError)
    }

    @Test fun `a VERSION_CONFLICT keeps the reason, reloads, and the next press sends the reloaded version under a new key`() = runBlocking {
        fake.on("POST", path, Answer.problem(409, "VERSION_CONFLICT"), answer(active = false, version = 7))
        val m = model { reloads++; current = MemberPageFixtures.member(active = true, version = 6); true }
        m.setReason("because")
        assertFalse(m.confirm())
        assertEquals(1, reloads)
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        assertEquals("because", m.state.value.reason)
        assertTrue(m.confirm())
        assertEquals("6", body(1)["expected_version"]!!.jsonPrimitive.content)
        assertNotEquals(key(0), key(1))
    }

    @Test fun `the direction is fixed when the window opens, even when the reload returns the member already switched`() = runBlocking {
        // Opened on an active member (deactivate). Another manager deactivates them meanwhile: the reload is inactive at v6.
        fake.on("POST", path, Answer.problem(409, "VERSION_CONFLICT"), answer(active = false, version = 7))
        val m = model { reloads++; current = MemberPageFixtures.member(active = false, version = 6); true }
        assertFalse(m.activating)
        m.setReason("because")
        assertFalse(m.confirm())
        assertFalse("the window did not flip to activate", m.activating)
        assertTrue(m.confirm())
        assertEquals("false", body(1)["active"]!!.jsonPrimitive.content)
        assertEquals("6", body(1)["expected_version"]!!.jsonPrimitive.content)
        assertNotEquals(key(0), key(1))
    }

    @Test fun `feedback follows the direction`() = runBlocking {
        fake.on("POST", path, answer(active = false, version = 4))
        val off = model()
        off.setReason("x")
        off.submit()
        awaitUntil { off.done.value }
        assertEquals(K.FEEDBACK_MEMBERSHIP_DEACTIVATED, Feedback.message.value)
        Feedback.clear()
        current = MemberPageFixtures.member(active = false, version = 4)
        fake.on("POST", path, answer(active = true, version = 5))
        val on = model()
        on.setReason("x")
        on.submit()
        awaitUntil { on.done.value }
        assertEquals(K.FEEDBACK_MEMBERSHIP_ACTIVATED, Feedback.message.value)
    }

    @Test fun `the feedback follows the member the server answered, not the page's re-read member`() = runBlocking {
        // Opened on an inactive member (activate). The server activates them; by the time the answer is handled the page
        // has read the member again and holds someone inactive again. The note must still say activated.
        current = MemberPageFixtures.member(active = false, version = 4)
        fake.on("POST", path) { current = MemberPageFixtures.member(active = false, version = 6); answer(active = true, version = 5) }
        val m = model()
        m.setReason("paid")
        m.submit()
        awaitUntil { m.done.value }
        assertEquals(K.FEEDBACK_MEMBERSHIP_ACTIVATED, Feedback.message.value)
    }

    @Test fun `a conflict announces the member so the list reads again`() = runBlocking {
        fake.on("POST", path, Answer.problem(409, "VERSION_CONFLICT"))
        val heard = mutableListOf<String>()
        val job = launch(start = CoroutineStart.UNDISPATCHED) { MemberChanges.events.collect { heard += it } }
        try {
            val m = model()
            m.setReason("because")
            assertFalse(m.confirm())
            awaitUntil { heard.isNotEmpty() }
            assertTrue("m1" in heard)
        } finally {
            job.cancel()
        }
    }

    @Test fun `success announces the member`() = runBlocking {
        fake.on("POST", path, answer(active = false, version = 4))
        val heard = mutableListOf<String>()
        val job = launch(start = CoroutineStart.UNDISPATCHED) { MemberChanges.events.collect { heard += it } }
        try {
            val m = model()
            m.setReason("x")
            assertTrue(m.confirm())
            awaitUntil { heard.isNotEmpty() }
            assertEquals(listOf("m1"), heard)
        } finally {
            job.cancel()
        }
    }

    @Test fun `a press after a successful write sends nothing more`() = runBlocking {
        fake.on("POST", path, answer(active = false, version = 4))
        val m = model()
        m.setReason("x")
        m.submit()
        awaitUntil { m.done.value }
        m.submit()
        assertFalse(m.confirm())
        assertEquals(1, fake.requestsTo("POST", path).size)

        val viaConfirm = model()
        viaConfirm.setReason("x")
        assertTrue(viaConfirm.confirm())
        assertFalse(viaConfirm.confirm())
        viaConfirm.submit()
        assertEquals(2, fake.requestsTo("POST", path).size)
    }

    @Test fun `the window is gone once the page no longer has the member`() {
        val m = model()
        assertFalse(m.gone)
        current = null
        assertTrue(m.gone)
    }
}
