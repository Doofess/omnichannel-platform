package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.strings.K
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
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import dev.omni.pilot.testing.Answer as FakeAnswer

class RequestAnswerModelTest {
    private val fake = FakeApi()
    private var conflicts = 0
    private var current: Member = withRequest(2)

    private fun withRequest(version: Int) = MemberPageFixtures.member(request = MemberPageFixtures.requestJson(version = version))

    private val answered = FakeAnswer.ok(
        """{"id":"r1","state":"open","member_a":{"member_id":"m1","display_name":"Dana","answer":"confirm","via":"desk"},
        |"member_b":{"member_id":"m2","display_name":"Lior","answer":null,"via":null},"requested_by_staff_id":"s9",
        |"requested_at":"2026-11-01T08:00:00.000Z","expires_at":"2026-11-08T08:00:00.000Z","couple_id":null,"version":3}""".trimMargin().replace("\n", ""),
    )

    private fun model(action: RequestAction, role: ActingRole = ActingRole.manager) =
        RequestAnswerModel(fake.api, ActingContext(fake.api, "b1", role, MemberFixtures.me), appScope(), { current }, action, { conflicts++; true })

    private fun body(path: String, i: Int = 0): JsonObject = Json.parseToJsonElement(fake.requestsTo("POST", path)[i].body).jsonObject

    private val withdraw = "/branches/b1/couple-requests/r1/withdraw"
    private val desk = "/branches/b1/couple-requests/r1/desk-answer"

    @Test fun `building a desk model sends nothing and a second model starts clean`() = runBlocking {
        // The real Back press is in CoupleRequestRowTest `system back on the desk confirm window...`.
        val m = model(RequestAction.Desk("m1", "Dana", "confirm"))
        assertEquals("r1", m.request?.id)
        assertFalse(m.gone)
        assertTrue(fake.requests.isEmpty())
        // A window opened afterwards starts clean: it has its own key and no error.
        val again = model(RequestAction.Desk("m1", "Dana", "confirm"))
        assertNull(again.state.value.error)
        assertTrue(fake.requests.isEmpty())
    }

    @Test fun `desk decline sends decline for that member`() = runBlocking {
        fake.on("POST", desk, answered)
        Feedback.clear()
        val m = model(RequestAction.Desk("m2", "Lior", "decline"))
        assertTrue(m.confirm())
        assertEquals("m2", body(desk)["member_id"]!!.jsonPrimitive.content)
        assertEquals("decline", body(desk)["answer"]!!.jsonPrimitive.content)
        assertEquals(K.FEEDBACK_DESK_ANSWERED, Feedback.message.value)
    }

    @Test fun `withdraw sends the request version`() = runBlocking {
        fake.on("POST", withdraw, answered)
        Feedback.clear()
        val m = model(RequestAction.Withdraw, ActingRole.consultant)
        assertTrue(m.confirm())
        assertEquals("2", body(withdraw)["expected_version"]!!.jsonPrimitive.content)
        assertEquals(K.FEEDBACK_LINK_WITHDRAWN, Feedback.message.value)
    }

    @Test fun `withdraw after a conflict sends the reloaded version`() = runBlocking {
        fake.on("POST", withdraw, FakeAnswer.problem(409, "VERSION_CONFLICT"), answered)
        val m = model(RequestAction.Withdraw)
        assertFalse(m.confirm())
        assertEquals(1, conflicts)
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        current = withRequest(3)
        assertTrue(m.confirm())
        assertEquals("2", body(withdraw, 0)["expected_version"]!!.jsonPrimitive.content)
        assertEquals("3", body(withdraw, 1)["expected_version"]!!.jsonPrimitive.content)
        val keys = fake.requestsTo("POST", withdraw).map { it.headers["idempotency-key"] }
        assertNotEquals(keys[0], keys[1])
    }

    @Test fun `a closed request shows its text and reloads`() = runBlocking {
        fake.on("POST", withdraw, FakeAnswer.problem(409, "COUPLE_REQUEST_CLOSED"))
        val m = model(RequestAction.Withdraw)
        assertFalse(m.confirm())
        assertEquals("COUPLE_REQUEST_CLOSED", m.state.value.error)
        assertEquals(1, conflicts)
        // The reload drops the request, but the window stays open with its text and cannot be confirmed again.
        current = MemberPageFixtures.member()
        assertFalse(m.gone)
        assertTrue(m.state.value.closed)
        assertNull(m.request)
        assertNotNull(m.shown)
        assertFalse(m.confirm())
        assertEquals(1, fake.requestsTo("POST", withdraw).size)
    }

    @Test fun `a conflict that leaves no request closes the window`() = runBlocking {
        fake.on("POST", withdraw, FakeAnswer.problem(409, "VERSION_CONFLICT"))
        val m = model(RequestAction.Withdraw)
        assertFalse(m.confirm())
        current = MemberPageFixtures.member()
        assertTrue(m.gone)
    }

    @Test fun `a retry after a dropped connection reuses the key`() = runBlocking {
        fake.on("POST", withdraw, FakeAnswer.NetworkFailure, answered)
        val m = model(RequestAction.Withdraw)
        assertFalse(m.confirm())
        assertTrue(m.confirm())
        val keys = fake.requestsTo("POST", withdraw).map { it.headers["idempotency-key"] }
        assertEquals(keys[0], keys[1])
    }

    @Test fun `the window closes when the request is gone`() = runBlocking {
        val m = model(RequestAction.Withdraw)
        assertFalse(m.gone)
        current = MemberPageFixtures.member()
        assertTrue(m.gone)
        assertNull(m.request)
        // Nothing is sent for a request that is not there.
        assertFalse(m.confirm())
        assertTrue(fake.requests.isEmpty())
    }
}
