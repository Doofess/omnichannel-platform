package dev.omni.pilot.home

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.ui.Feedback
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import dev.omni.pilot.testing.Answer as FakeAnswer

class CoupleRequestsViewModelTest {
    private val fake = FakeApi()
    private val list = "/branches/b1/me/couple-requests"
    private val confirmPath = "$list/r1/confirm"
    private val declinePath = "$list/r1/decline"

    private fun request(id: String = "r1", name: String = "Lior") =
        """{"id":"$id","partner_name":"$name","expires_at":"2026-11-08T08:00:00.000Z"}"""

    private fun requests(vararg ids: String) = FakeAnswer.ok("[" + ids.joinToString(",") { request(it) } + "]")

    private fun answered(state: String) = FakeAnswer.ok("""{"id":"r1","state":"$state","couple_id":null}""")

    private fun vm(role: ActingRole = ActingRole.member) =
        CoupleRequestsViewModel(fake.api, ActingContext(fake.api, "b1", role, MemberFixtures.me))

    @Test fun `a staff role makes no call`() = runBlocking {
        for (role in listOf(ActingRole.trainer, ActingRole.consultant, ActingRole.receptionist, ActingRole.manager)) {
            val m = vm(role)
            m.refresh()
            assertTrue(m.state.value.requests.isEmpty())
        }
        assertTrue(fake.requests.isEmpty())
    }

    @Test fun `confirm sends the key and refreshes`() = runBlocking {
        Feedback.clear()
        fake.on("GET", list, requests("r1"), requests())
        fake.on("POST", confirmPath, answered("open"))
        val m = vm()
        m.refresh()
        assertEquals(listOf("r1"), m.state.value.requests.map { it.id })
        m.confirm("r1")
        assertTrue(fake.requestsTo("POST", confirmPath)[0].headers["idempotency-key"]!!.isNotEmpty())
        assertEquals(K.FEEDBACK_COUPLE_CONFIRMED, Feedback.message.value)
        assertEquals(K.FEEDBACK_COUPLE_CONFIRMED_LINE, Feedback.note.value!!.lines[0].key)
        assertEquals("Lior", Feedback.note.value!!.lines[0].args["name"])
        assertEquals(2, fake.requestsTo("GET", list).size)
        assertTrue(m.state.value.requests.isEmpty())
        assertNull(m.state.value.busyId)
    }

    @Test fun `the second confirmation says the couple is linked`() = runBlocking {
        Feedback.clear()
        fake.on("GET", list, requests("r1"), requests())
        fake.on("POST", confirmPath, answered("linked"))
        val m = vm()
        m.refresh()
        m.confirm("r1")
        assertEquals(K.FEEDBACK_COUPLE_LINKED, Feedback.message.value)
        assertEquals("Lior", Feedback.note.value!!.args["name"])
        assertTrue(Feedback.note.value!!.lines.isEmpty())
    }

    @Test fun `decline sends nothing until the window is confirmed`() = runBlocking {
        Feedback.clear()
        fake.on("GET", list, requests("r1"), requests())
        fake.on("POST", declinePath, answered("declined"))
        val m = vm()
        m.refresh()
        m.askDecline("r1")
        assertEquals("r1", m.state.value.declining)
        m.dismissDecline()
        assertNull(m.state.value.declining)
        assertTrue(fake.requestsTo("POST", declinePath).isEmpty())
        m.askDecline("r1")
        m.decline()
        assertEquals(1, fake.requestsTo("POST", declinePath).size)
        assertEquals(K.FEEDBACK_COUPLE_DECLINED, Feedback.message.value)
        assertNull(m.state.value.declining)
        assertEquals(2, fake.requestsTo("GET", list).size)
    }

    @Test fun `staff-worded refusals show the reception copy and keep the card`() = runBlocking {
        for (code in listOf("COUPLE_TRAINER_MISMATCH", "MEMBER_ALREADY_LINKED", "INVALID_REQUEST", "MEMBER_INACTIVE")) {
            val f = FakeApi()
            f.on("GET", list, requests("r1"))
            f.on("POST", confirmPath, FakeAnswer.problem(409, code))
            val m = CoupleRequestsViewModel(f.api, ActingContext(f.api, "b1", ActingRole.member, MemberFixtures.me))
            m.refresh()
            m.confirm("r1")
            assertEquals(code, K.COUPLE_CARD_CONTACT_RECEPTION, m.state.value.errors["r1"])
            assertEquals(listOf("r1"), m.state.value.requests.map { it.id })
            assertEquals(code, 1, f.requestsTo("GET", list).size)
        }
    }

    @Test fun `a network failure keeps the generic text`() = runBlocking {
        fake.on("GET", list, requests("r1"))
        fake.on("POST", confirmPath, FakeAnswer.NetworkFailure, answered("open"))
        val m = vm()
        m.refresh()
        m.confirm("r1")
        assertEquals(K.COMMON_NETWORK_ERROR, m.state.value.errors["r1"])
        assertEquals(1, fake.requestsTo("GET", list).size)
        // The same key goes again after a dropped connection.
        m.confirm("r1")
        val keys = fake.requestsTo("POST", confirmPath).map { it.headers["idempotency-key"] }
        assertEquals(keys[0], keys[1])
    }

    @Test fun `a closed request keeps the card with its text`() = runBlocking {
        fake.on("GET", list, requests("r1"))
        fake.on("POST", confirmPath, FakeAnswer.problem(409, "COUPLE_REQUEST_CLOSED"), answered("open"))
        val m = vm()
        m.refresh()
        m.confirm("r1")
        assertEquals("COUPLE_REQUEST_CLOSED", m.state.value.errors["r1"])
        assertEquals(listOf("r1"), m.state.value.requests.map { it.id })
        assertEquals(1, fake.requestsTo("GET", list).size)
        // A server answer ends the intent: the next press has a new key.
        m.confirm("r1")
        val keys = fake.requestsTo("POST", confirmPath).map { it.headers["idempotency-key"] }
        assertNotEquals(keys[0], keys[1])
    }

    @Test fun `a failed decline shows the same reception copy`() = runBlocking {
        Feedback.clear()
        fake.on("GET", list, requests("r1"))
        fake.on("POST", declinePath, FakeAnswer.problem(422, "MEMBER_INACTIVE"))
        val m = vm()
        m.refresh()
        m.askDecline("r1")
        m.decline()
        assertEquals(K.COUPLE_CARD_CONTACT_RECEPTION, m.state.value.errors["r1"])
        assertNull(m.state.value.declining)
        assertNull(Feedback.message.value)
        assertEquals(1, fake.requestsTo("GET", list).size)
    }

    @Test fun `a decline that never arrived keeps the generic text, closes the window and reuses its key`() = runBlocking {
        Feedback.clear()
        fake.on("GET", list, requests("r1"))
        fake.on("POST", declinePath, FakeAnswer.NetworkFailure, FakeAnswer.ok("""{"id":"r1","state":"declined","couple_id":null}"""))
        val m = vm()
        m.refresh()
        m.askDecline("r1")
        m.decline()
        assertEquals(K.COMMON_NETWORK_ERROR, m.state.value.errors["r1"])
        assertNull(m.state.value.declining)
        assertNull(Feedback.message.value)
        assertEquals(1, fake.requestsTo("GET", list).size)
        // Asking again and confirming sends the same key: the server may have heard the first one.
        m.askDecline("r1")
        m.decline()
        val keys = fake.requestsTo("POST", declinePath).map { it.headers["idempotency-key"] }
        assertEquals(2, keys.size)
        assertEquals(keys[0], keys[1])
    }

    @Test fun `sign-in, timeout and rate-limit refusals keep their generic text, not the reception copy`() = runBlocking {
        for ((status, code) in listOf(401 to "UNAUTHENTICATED", 408 to "REQUEST_TIMEOUT", 429 to "RATE_LIMITED")) {
            for (decline in listOf(false, true)) {
                val f = FakeApi()
                f.on("GET", list, requests("r1"))
                f.on("POST", if (decline) declinePath else confirmPath, FakeAnswer.problem(status, code))
                val m = CoupleRequestsViewModel(f.api, ActingContext(f.api, "b1", ActingRole.member, MemberFixtures.me))
                m.refresh()
                if (decline) {
                    m.askDecline("r1")
                    m.decline()
                } else {
                    m.confirm("r1")
                }
                // The raw code, not a reception key: the card maps a code to its text, and these three must not map to the reception copy.
                assertEquals("$status decline=$decline", code, m.state.value.errors["r1"])
            }
        }
    }
}
