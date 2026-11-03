package dev.omni.pilot.requests

import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.appointments.detail.DetailFixtures
import dev.omni.pilot.requests.RequestFixtures.row
import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The cases of `packages/client-core/test/requests.test.ts`, one for one, with the same instants. */
class RequestRulesTest {
    private val manager = requestPowers(listOf("requests.decide_free_workout", "requests.decide_no_charge", "credits.grant_free_workout", "credits.cancel_no_charge"))
    private val vice = requestPowers(listOf("requests.decide_free_workout", "credits.grant_free_workout", "credits.request_no_charge"))
    private val reception = requestPowers(listOf("credits.request_free_workout"))
    private val trainer = requestPowers(listOf("credits.request_free_workout", "credits.request_no_charge"))

    // requestPowers
    @Test fun `no list means no power`() {
        assertEquals(RequestPowers(false, false, false, false, false, false), requestPowers(null))
        assertFalse(requestPowers(null).sees)
    }

    @Test fun `a receptionist can only ask for a free workout`() {
        assertEquals(RequestPowers(decideFree = false, decideNoCharge = false, requestFree = true, requestNoCharge = false, giveFree = false, cancelNoCharge = false), reception)
        assertTrue(reception.sees)
    }

    @Test fun `a vice manager decides and gives free workouts, asks for no-charge, but does not decide it`() {
        assertTrue(vice.decideFree)
        assertTrue(vice.giveFree)
        assertTrue(vice.requestNoCharge)
        assertFalse(vice.decideNoCharge)
    }

    // mayDecide
    @Test fun `never on an own row`() {
        assertFalse(mayDecide(row(by = "s1"), manager, "s1"))
    }

    @Test fun `not on a closed row or an unknown kind`() {
        assertFalse(mayDecide(row(state = "approved"), manager, "s1"))
        assertFalse(mayDecide(row(kind = "mystery"), manager, "s1"))
    }

    @Test fun `no-charge needs the no-charge decide power`() {
        assertTrue(mayDecide(row(kind = "no_charge_cancel"), manager, "s1"))
        assertFalse(mayDecide(row(kind = "no_charge_cancel"), vice, "s1"))
        assertTrue(mayDecide(row(), vice, "s1"))
    }

    // mayWithdraw
    @Test fun `own open row in the filing role with the power`() {
        val own = row(by = "s1")
        assertTrue(mayWithdraw(own, trainer, "s1", "trainer"))
        assertTrue(isOwn(own, "s1"))
    }

    @Test fun `not in another role, without the power (D314), on a closed row or another person row`() {
        val own = row(by = "s1")
        assertFalse(mayWithdraw(own, trainer, "s1", "manager"))
        assertFalse(mayWithdraw(own, requestPowers(emptyList()), "s1", "trainer"))
        assertFalse(mayWithdraw(row(by = "s1", state = "rejected"), trainer, "s1", "trainer"))
        assertFalse(mayWithdraw(row(), trainer, "s1", "trainer"))
    }

    @Test fun `an unknown own staff id owns nothing`() {
        assertFalse(isOwn(row(by = "s1"), null))
    }

    // requestAge
    @Test fun `counts Jerusalem calendar days, not 24 h`() {
        assertEquals(RequestAge.Today, requestAge("2026-11-03T22:30:00Z", Instant.parse("2026-11-04T08:00:00Z")))
        assertEquals(RequestAge.Yesterday, requestAge("2026-11-02T08:00:00Z", Instant.parse("2026-11-03T08:00:00Z")))
        assertEquals(RequestAge.Days(2), requestAge("2026-11-02T08:00:00Z", Instant.parse("2026-11-04T08:00:00Z")))
    }

    @Test fun `holds across the end of DST on 2026-10-25`() {
        assertEquals(RequestAge.Days(2), requestAge("2026-10-24T20:30:00Z", Instant.parse("2026-10-26T08:00:00Z")))
        assertEquals(RequestAge.Yesterday, requestAge("2026-10-25T21:30:00Z", Instant.parse("2026-10-26T08:00:00Z")))
    }

    // ordering
    @Test fun `open rows run oldest first`() {
        val out = openOldestFirst(listOf(row(id = "b", createdAt = "2026-11-02T00:00:00Z"), row(id = "a", createdAt = "2026-11-01T00:00:00Z")))
        assertEquals(listOf("a", "b"), out.map { it.id })
    }

    @Test fun `recent decisions merge newest first and stop at 20`() {
        fun mk(n: Int, s: String) = row(id = "$s$n", state = s, decidedAt = Instant.parse("2026-11-01T00:00:00Z").plusSeconds(60L * n).toString())
        val approved = List(15) { mk(it, "approved") }
        val rejected = List(15) { mk(it + 20, "rejected") }
        val out = recentDecisions(approved, rejected)
        assertEquals(20, out.size)
        assertEquals("rejected34", out[0].id)
    }

    // mayAskNoCharge
    private fun appt(kind: String, source: String): Appointment =
        OmniJson.json.decodeFromString(Appointment.serializer(), DetailFixtures.appt(kind = kind, credit = """{"source":"$source","returned":false}"""))

    @Test fun `a trainer session funded by a package, for a role that asks`() {
        assertTrue(mayAskNoCharge(appt("trainer", "package"), trainer))
    }

    @Test fun `not an override credit, a consultant meeting, a manager or a receptionist`() {
        assertFalse(mayAskNoCharge(appt("trainer", "manager_override"), trainer))
        assertFalse(mayAskNoCharge(appt("consultant", "package"), trainer))
        assertFalse(mayAskNoCharge(appt("trainer", "package"), manager))
        assertFalse(mayAskNoCharge(appt("trainer", "package"), reception))
    }
}
