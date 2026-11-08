package dev.omni.pilot.desk

import dev.omni.pilot.api.model.DeskRequestItem
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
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

class DeskDecisionModelTest {
    private val fake = FakeApi()
    private val approve = "${DeskFixtures.BASE}/d1/approve"
    private val decline = "${DeskFixtures.BASE}/d1/decline"
    private var changed = 0

    private fun model(item: DeskRequestItem = DeskFixtures.item(), choice: DeskChoice = DeskChoice.Approve, api: FakeApi = fake) =
        DeskDecisionModel(api.api, DeskFixtures.acting(api), item, choice, onChanged = { changed++ })

    private val approved = Answer.ok("""{"state":"approved","member_id":"m1"}""")

    private fun body(path: String = approve, i: Int = 0): JsonObject = Json.parseToJsonElement(fake.requestsTo("POST", path)[i].body).jsonObject

    private fun keys(path: String = approve) = fake.requestsTo("POST", path).map { it.headers["idempotency-key"] }

    @Test fun `approve sign_in sends both ids and the typed reference`() = runBlocking {
        fake.on("POST", approve, approved)
        val m = model(DeskFixtures.item(kind = "sign_in", member = "m1" to "Dana", staff = "s1" to "Dana"))
        m.setReference(" ab12cd ")
        assertTrue(m.canConfirm)
        m.confirm()
        val b = body()
        assertEquals("m1", b["member_id"]?.jsonPrimitive?.content)
        assertEquals("s1", b["staff_id"]?.jsonPrimitive?.content)
        assertEquals("AB12CD", b["reference"]?.jsonPrimitive?.content)
        assertEquals("receptionist", fake.requestsTo("POST", approve).single().headers["x-acting-role"])
        assertTrue(m.state.value.done)
        assertEquals(1, changed)
    }

    @Test fun `approve sign_in writes a null for the id it does not have`() = runBlocking {
        fake.on("POST", approve, approved)
        val m = model(DeskFixtures.item(kind = "sign_in", member = "m1" to "Dana", staff = null))
        m.setReference("AB12CD")
        m.confirm()
        assertEquals(JsonNull, body()["staff_id"])
    }

    @Test fun `every approval sends a typed reference, for either client`() = runBlocking {
        for (client in listOf("android", "windows")) {
            val other = FakeApi()
            other.on("POST", approve, approved)
            val m = model(DeskFixtures.item(client = client), api = other)
            m.setReference("ef34ab")
            m.confirm()
            val sent = Json.parseToJsonElement(other.requestsTo("POST", approve).single().body).jsonObject
            assertEquals(client, "EF34AB", sent["reference"]?.jsonPrimitive?.content)
        }
    }

    @Test fun `confirm stays off until six characters are typed`() = runBlocking {
        fake.on("POST", approve, approved)
        val m = model()
        assertTrue("an approval always needs the reference", m.needsReference)
        assertFalse("nothing typed", m.canConfirm)
        m.confirm()
        assertTrue(fake.requestsTo("POST", approve).isEmpty())
        m.setReference("ab12c")
        assertFalse("five characters", m.canConfirm)
        m.setReference("ab12cd")
        assertTrue("six characters", m.canConfirm)
    }

    @Test fun `reference is normalized`() {
        val m = model()
        m.setReference("ab 12-cd")
        assertEquals("AB12CD", m.state.value.reference)
        m.setReference("zz9f")
        assertEquals("9F", m.state.value.reference)
        m.setReference("abcdef0123")
        assertEquals("ABCDEF", m.state.value.reference)
        assertTrue(m.canConfirm)
        m.setReference("abcde")
        assertFalse("five characters are not enough", m.canConfirm)
    }

    @Test fun `a sign_in approve needs six characters and sends nothing before`() = runBlocking {
        fake.on("POST", approve, approved)
        val m = model()
        m.setReference("ab12")
        assertFalse(m.canConfirm)
        m.confirm()
        assertTrue(fake.requestsTo("POST", approve).isEmpty())
        assertFalse(m.state.value.done)
    }

    @Test fun `mismatch keeps the dialog open`() = runBlocking {
        fake.on("POST", approve, Answer.problem(422, "DESK_REFERENCE_MISMATCH"), approved)
        val m = model()
        m.setReference("AB12CD")
        m.confirm()
        assertEquals("DESK_REFERENCE_MISMATCH", m.state.value.error)
        assertFalse(m.state.value.stale)
        assertFalse(m.state.value.done)
        assertEquals(0, changed)
        assertTrue("the approver may type it again", m.canConfirm)
        m.setReference("AB12CE")
        assertNull("typing clears the old error", m.state.value.error)
        m.confirm()
        assertTrue(m.state.value.done)
        assertEquals(1, changed)
        assertNotEquals(keys()[0], keys()[1])
    }

    @Test fun `closed marks stale and reloads`() = runBlocking {
        for (code in listOf("DESK_REQUEST_CLOSED", "VERSION_CONFLICT")) {
            val other = FakeApi()
            other.on("POST", approve, Answer.problem(409, code))
            changed = 0
            val m = model(api = other)
            m.setReference("AB12CD")
            m.confirm()
            assertEquals(code, m.state.value.error)
            assertTrue(code, m.state.value.stale)
            assertFalse(code, m.state.value.done)
            assertFalse("a stale dialog cannot confirm", m.canConfirm)
            assertEquals(code, 1, changed)
        }
    }

    @Test fun `decline posts to decline`() = runBlocking {
        fake.on("POST", decline, Answer.ok("""{"state":"declined"}"""))
        val m = model(choice = DeskChoice.Decline)
        assertTrue("declining needs no reference", m.canConfirm)
        m.confirm()
        assertEquals(1, fake.requestsTo("POST", decline).size)
        assertTrue(fake.requestsTo("POST", approve).isEmpty())
        assertEquals("{}", fake.requestsTo("POST", decline).single().body)
        assertTrue(m.state.value.done)
        assertEquals(1, changed)
    }

    @Test fun `decline of a closed request is stale too`() = runBlocking {
        fake.on("POST", decline, Answer.problem(409, "DESK_REQUEST_CLOSED"))
        val m = model(choice = DeskChoice.Decline)
        m.confirm()
        assertTrue(m.state.value.stale)
        assertEquals(1, changed)
    }

    @Test fun `retry after a lost answer reuses the key`() = runBlocking {
        fake.on("POST", approve, Answer.NetworkFailure, approved)
        val m = model()
        m.setReference("AB12CD")
        m.confirm()
        assertNotNull(m.state.value.error)
        assertFalse(m.state.value.done)
        assertEquals(0, changed)
        m.confirm()
        assertTrue(m.state.value.done)
        assertEquals(2, keys().size)
        assertEquals(1, keys().distinct().size)
    }
}
