package dev.omni.pilot.accounts

import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.ui.Feedback
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class RecoveryModelTest {
    private val fake = FakeApi()
    private var done = 0

    @Before fun clean() = Feedback.clear()

    private fun model(subject: AccountSubject) =
        RecoveryModel(fake.api, AccountsFixtures.acting(fake), subject, onDone = { done++ })

    private fun filled(subject: AccountSubject, phone: String = "+972509700002"): RecoveryModel =
        model(subject).also {
            it.setPhone(phone)
            it.setIdChecked(true)
            it.setReason("New SIM")
        }

    private fun body(): JsonObject = Json.parseToJsonElement(fake.requestsTo("POST", AccountsFixtures.RECOVERIES).single().body).jsonObject

    // The contract's ids are nullable but not optional: the server refuses a body without the key (review C1), so the
    // other id must go as an explicit null.
    private fun absent(b: JsonObject, key: String) = b.containsKey(key) && b[key] == JsonNull

    @Test fun `member body names only the member`() = runBlocking {
        fake.on("POST", AccountsFixtures.RECOVERIES, Answer.ok(AccountsFixtures.STARTED))
        filled(AccountsFixtures.member).confirm()
        val b = body()
        assertEquals("m1", b["member_id"]?.jsonPrimitive?.content)
        assertTrue(absent(b, "staff_id"))
        assertEquals("+972509700002", b["new_phone_e164"]?.jsonPrimitive?.content)
        assertEquals("true", b["id_checked"]?.jsonPrimitive?.content)
        assertEquals("New SIM", b["reason"]?.jsonPrimitive?.content)
    }

    @Test fun `staff body names only the staff member`() = runBlocking {
        fake.on("POST", AccountsFixtures.RECOVERIES, Answer.ok(AccountsFixtures.STARTED))
        filled(AccountsFixtures.staff).confirm()
        val b = body()
        assertEquals("s2", b["staff_id"]?.jsonPrimitive?.content)
        assertTrue(absent(b, "member_id"))
    }

    @Test fun `local number is normalized`() = runBlocking {
        fake.on("POST", AccountsFixtures.RECOVERIES, Answer.ok(AccountsFixtures.STARTED))
        filled(AccountsFixtures.member, "050-970-0002").confirm()
        assertEquals("+972509700002", body()["new_phone_e164"]?.jsonPrimitive?.content)
    }

    @Test fun `the number starts with the Israeli prefix`() {
        assertEquals("+972", model(AccountsFixtures.member).state.value.phone)
    }

    @Test fun `invalid number sets phone error`() = runBlocking {
        val m = filled(AccountsFixtures.member, "12ab")
        m.confirm()
        assertEquals("PHONE_INVALID", m.state.value.phoneError)
        assertTrue(fake.requestsTo("POST", AccountsFixtures.RECOVERIES).isEmpty())
        assertFalse(m.state.value.done)
        m.setPhone("+972509700002")
        assertEquals(null, m.state.value.phoneError)
    }

    @Test fun `id check is required`() = runBlocking {
        val m = model(AccountsFixtures.member)
        m.setPhone("+972509700002")
        m.setReason("New SIM")
        assertFalse(m.canConfirm)
        m.confirm()
        assertTrue(fake.requestsTo("POST", AccountsFixtures.RECOVERIES).isEmpty())
        m.setIdChecked(true)
        assertTrue(m.canConfirm)
        m.setReason(" ")
        assertFalse(m.canConfirm)
    }

    @Test fun `phone already bound is shown`() = runBlocking {
        fake.on("POST", AccountsFixtures.RECOVERIES, Answer.problem(409, "PHONE_ALREADY_BOUND"))
        val m = filled(AccountsFixtures.member)
        m.confirm()
        assertEquals("PHONE_ALREADY_BOUND", m.state.value.error)
        assertFalse(m.state.value.done)
        assertFalse(m.state.value.busy)
        assertEquals(0, done)
    }

    @Test fun `success calls on done`() = runBlocking {
        fake.on("POST", AccountsFixtures.RECOVERIES, Answer.ok(AccountsFixtures.STARTED))
        val m = filled(AccountsFixtures.member)
        m.confirm()
        assertTrue(m.state.value.done)
        assertEquals(1, done)
        assertEquals(K.RECOVERY_DONE, Feedback.message.value)
    }

    @Test fun reason_stops_at_200_characters() {
        val m = model(AccountsFixtures.member)
        m.setReason("y".repeat(250))
        assertEquals("y".repeat(200), m.state.value.reason)
    }
}
