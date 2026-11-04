package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.api.model.StandingSeries
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.hebrew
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

class StopSeriesModelTest {
    private val fake = FakeApi()
    private val stopPath = "${StandingFixtures.SERIES}/sr1/stop"
    private var current: StandingSeries? = StandingFixtures.series()
    private var conflicts = 0

    private fun model(role: ActingRole = ActingRole.trainer, me: Me = MemberFixtures.meFor(role), onConflict: suspend () -> Boolean = { conflicts++; true }) =
        StopSeriesModel(fake.api, ActingContext(fake.api, "b1", role, me), appScope(), "p-s1", { current }, onConflict)

    private fun body(i: Int = 0): JsonObject = Json.parseToJsonElement(fake.requestsTo("POST", stopPath)[i].body).jsonObject

    private fun stopped(cancelled: List<String>? = null) =
        StandingFixtures.written(StandingFixtures.seriesJson(state = "stopped"), cancelled = cancelled)

    @Test fun `keeps booked sessions by default`() = runBlocking {
        fake.on("POST", stopPath, stopped())
        val before = AppointmentChanges.version.value
        val m = model()
        assertEquals("keep", m.state.value.booked)
        assertTrue(m.confirm())
        assertEquals("3", body()["expected_version"]!!.jsonPrimitive.content)
        assertEquals("keep", body()["booked_future"]!!.jsonPrimitive.content)
        assertFalse(body().containsKey("reason"))
        assertNotNull(m.state.value.result)
        assertTrue(AppointmentChanges.version.value > before)
    }

    @Test fun `the manager family needs a reason on any stop, a trainer without the permission does not`() = runBlocking {
        for (role in listOf(ActingRole.vice_manager, ActingRole.fitness_manager, ActingRole.area_manager, ActingRole.chain_admin)) {
            val m = model(role)
            assertTrue("$role hint", m.needsManagerReason)
            assertFalse("$role confirms without a reason", m.confirm())
            assertTrue("$role reasonError", m.state.value.reasonError)
        }
        assertFalse(model(ActingRole.trainer).needsManagerReason)
        assertTrue(model(ActingRole.trainer, MemberFixtures.meAllowing(ActingRole.trainer, "availability.manage_any")).needsManagerReason)
    }

    @Test fun `cancels them when chosen and a manager needs a reason`() = runBlocking {
        fake.on("POST", stopPath, stopped(cancelled = listOf("a1")))
        val m = model(ActingRole.manager)
        m.setBooked("cancel")
        assertFalse(m.confirm())
        assertTrue(m.state.value.reasonError)
        assertTrue(m.state.value.focusTick > 0)
        assertTrue(fake.requestsTo("POST", stopPath).isEmpty())
        m.setReason(" Moved away ")
        assertFalse(m.state.value.reasonError)
        assertTrue(m.confirm())
        assertEquals("cancel", body()["booked_future"]!!.jsonPrimitive.content)
        assertEquals("Moved away", body()["reason"]!!.jsonPrimitive.content)
    }

    @Test fun `a requester cancelling booked sessions needs a reason (D311)`() = runBlocking {
        fake.on("POST", stopPath, stopped(cancelled = listOf("a1")))
        val m = model(ActingRole.trainer)
        m.setBooked("cancel")
        assertFalse(m.confirm())
        assertTrue(m.state.value.reasonError)
        assertTrue(fake.requestsTo("POST", stopPath).isEmpty())
        m.setReason(" Moved away ")
        assertTrue(m.confirm())
        assertEquals("Moved away", body()["reason"]!!.jsonPrimitive.content)
    }

    @Test fun `a role that may cancel without charge sends cancel with no reason`() = runBlocking {
        fake.on("POST", stopPath, stopped(cancelled = listOf("a1")))
        val m = model(ActingRole.trainer, MemberFixtures.meAllowing(ActingRole.trainer, "credits.cancel_no_charge"))
        m.setBooked("cancel")
        assertTrue(m.confirm())
        assertFalse(body().containsKey("reason"))
    }

    @Test fun `stop after a conflict sends the reloaded version`() = runBlocking {
        fake.on("POST", stopPath, FakeAnswer.problem(409, "VERSION_CONFLICT"), stopped())
        val m = model(ActingRole.manager, onConflict = {
            conflicts++
            current = StandingFixtures.series(StandingFixtures.seriesJson(version = 4))
            true
        })
        m.setReason("Moved")
        assertFalse(m.confirm())
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        assertEquals(1, conflicts)
        assertEquals("Moved", m.state.value.reason)
        assertTrue(m.confirm())
        assertEquals("3", body(0)["expected_version"]!!.jsonPrimitive.content)
        assertEquals("4", body(1)["expected_version"]!!.jsonPrimitive.content)
        assertEquals("Moved", body(1)["reason"]!!.jsonPrimitive.content)
        val keys = fake.requestsTo("POST", stopPath).map { it.headers["idempotency-key"] }
        assertNotEquals(keys[0], keys[1])
        assertNull(m.state.value.error)
    }

    @Test fun `a retry after a dropped connection reuses the key, an edit makes a new one`() = runBlocking {
        fake.on("POST", stopPath, FakeAnswer.NetworkFailure, FakeAnswer.NetworkFailure, stopped())
        val m = model()
        m.confirm()
        m.confirm()
        m.setReason("x")
        assertTrue(m.confirm())
        val keys = fake.requestsTo("POST", stopPath).map { it.headers["idempotency-key"] }
        assertEquals(keys[0], keys[1])
        assertNotEquals(keys[1], keys[2])
    }

    @Test fun `stop closes when the series is no longer active`() = runBlocking {
        fake.on("POST", stopPath, stopped())
        val m = model()
        assertFalse(m.gone)
        current = StandingFixtures.series(StandingFixtures.seriesJson(state = "stopped"))
        assertTrue(m.gone)
        current = null
        assertTrue(m.gone)
        // The window's own stop makes the series inactive; the summary stays until it is closed.
        current = StandingFixtures.series()
        assertTrue(m.confirm())
        current = StandingFixtures.series(StandingFixtures.seriesJson(state = "stopped"))
        assertFalse(m.gone)
    }

    @Test fun `the stop summary says one session cancelled`() = runBlocking {
        val he = StringContext(Lang.he, Form.slash)
        // The envelope is parsed as JSON, so a reordered or extra envelope field cannot break the helper.
        fun result(cancelled: List<String>?): dev.omni.pilot.api.model.SeriesWriteResult {
            val envelope = Json.parseToJsonElement((StandingFixtures.written(cancelled = cancelled) as FakeAnswer.Reply).body).jsonObject
            return dev.omni.pilot.api.OmniJson.json.decodeFromJsonElement(dev.omni.pilot.api.model.SeriesWriteResult.serializer(), envelope.getValue("data"))
        }
        assertEquals(hebrew(K.STANDING_SUMMARY_CANCELLED_ONE), Standing.cancelledLine(result(listOf("a1")), he))
        assertEquals(hebrew(K.STANDING_SUMMARY_CANCELLED, "n" to 2), Standing.cancelledLine(result(listOf("a1", "a2")), he))
        assertEquals(hebrew(K.STANDING_SUMMARY_CANCELLED, "n" to 0), Standing.cancelledLine(result(null), he))
    }
}
