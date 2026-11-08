package dev.omni.pilot.accounts

import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.ui.Feedback
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class SessionsRevokeModelTest {
    private val fake = FakeApi()
    private var done = 0

    @Before fun clean() = Feedback.clear()

    private fun model(subject: AccountSubject) =
        SessionsRevokeModel(fake.api, AccountsFixtures.acting(fake), subject, onDone = { done++ })

    @Test fun `member revoke posts the reason to the member path`() = runBlocking {
        fake.on("POST", AccountsFixtures.MEMBER_REVOKE, Answer.ok(AccountsFixtures.REVOKED))
        val m = model(AccountsFixtures.member)
        m.setReason("  Lost phone ")
        m.confirm()
        val sent = fake.requestsTo("POST", AccountsFixtures.MEMBER_REVOKE).single()
        assertEquals("Lost phone", Json.parseToJsonElement(sent.body).jsonObject["reason"]?.jsonPrimitive?.content)
        assertEquals("manager", sent.headers["x-acting-role"])
        assertNotNull(sent.headers["idempotency-key"])
        assertTrue(m.state.value.done)
        assertEquals(1, done)
        assertEquals(K.SESSIONS_REVOKED, Feedback.message.value)
    }

    @Test fun `staff revoke uses the staff path`() = runBlocking {
        fake.on("POST", AccountsFixtures.STAFF_REVOKE, Answer.ok(AccountsFixtures.REVOKED))
        val m = model(AccountsFixtures.staff)
        m.setReason("Left the company")
        m.confirm()
        assertEquals(1, fake.requestsTo("POST", AccountsFixtures.STAFF_REVOKE).size)
        assertTrue(fake.requestsTo("POST", AccountsFixtures.MEMBER_REVOKE).isEmpty())
        assertTrue(m.state.value.done)
    }

    @Test fun `blank reason makes no call`() = runBlocking {
        val m = model(AccountsFixtures.member)
        m.setReason("   ")
        m.confirm()
        assertTrue(fake.requestsTo("POST", AccountsFixtures.MEMBER_REVOKE).isEmpty())
        assertEquals(K.COMMON_REASON_REQUIRED, m.state.value.error)
        assertFalse(m.state.value.done)
        assertEquals(0, done)
    }

    @Test fun `server error stays in the dialog`() = runBlocking {
        fake.on("POST", AccountsFixtures.MEMBER_REVOKE, Answer.problem(403, "STAFF_GRANT_REQUIRED"))
        val m = model(AccountsFixtures.member)
        m.setReason("Lost phone")
        m.confirm()
        assertEquals("STAFF_GRANT_REQUIRED", m.state.value.error)
        assertFalse(m.state.value.done)
        assertFalse(m.state.value.busy)
        assertEquals(0, done)
        assertEquals(null, Feedback.message.value)
    }

    @Test fun reason_stops_at_200_characters() {
        val m = model(AccountsFixtures.member)
        m.setReason("x".repeat(250))
        assertEquals("x".repeat(200), m.state.value.reason)
    }
}
