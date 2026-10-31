package dev.omni.pilot.appointments.detail

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.appointments.detail.DetailFixtures.PATH
import dev.omni.pilot.appointments.detail.DetailFixtures.appt
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.ui.Feedback
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class DurationModelTest {
    private val fake = FakeApi()
    private val path = "$PATH/duration"
    private val start = "2026-10-27T07:00:00Z"
    private val overlapExtra =
        """"overlap_confirmation":"tok-1","conflicts":[{"appointment_id":"x1","starts_at":"2026-10-27T07:00:00Z","ends_at":"2026-10-27T08:00:00Z"}]"""

    @Before fun clean() = Feedback.clear()

    private fun parse(json: String) = OmniJson.json.decodeFromString(Appointment.serializer(), json)

    /** The model with the detail's side faked: [shown] is the appointment it reads, [done] what it handed back. */
    private inner class Run(reload: (() -> Appointment)? = null) {
        var shown: Appointment = parse(appt(version = 3, actions = """["duration","cancel"]""", startsAt = start))
        var reloads = 0
        val done = mutableListOf<Appointment?>()
        private val keys = generateSequence(1) { it + 1 }.map { "key-$it" }.iterator()
        val model = DurationModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.me), CoroutineScope(Dispatchers.Unconfined),
            appt = { shown },
            onConflict = { reloads++; reload?.let { shown = it() } },
            newKey = { keys.next() },
            onDone = { done += it; if (it != null) shown = it },
        )

        fun ready(): DurationModel = model.also {
            it.more()
            it.setReason(" longer warm-up ")
        }
    }

    private fun keys() = fake.requestsTo("PATCH", path).map { it.headers["idempotency-key"] }
    private fun bodies() = fake.requestsTo("PATCH", path).map { it.body }

    @Test fun `starts at the current duration and shows the end`() {
        val m = Run().model
        assertEquals(60, m.state.value.minutes)
        assertFalse(m.state.value.changed)
        m.more()
        assertEquals(75, m.state.value.minutes)
        assertTrue(m.state.value.changed)
    }

    @Test fun `clamps at 15 and 240`() {
        val m = Run().model
        repeat(6) { m.less() }
        assertEquals(15, m.state.value.minutes)
        repeat(20) { m.more() }
        assertEquals(240, m.state.value.minutes)
    }

    @Test fun `needs a reason and a changed length`() = runBlocking {
        val m = Run().model
        m.setReason("x")
        assertFalse(m.state.value.changed)
        m.more()
        assertTrue(m.state.value.changed)
        m.setReason(" ")
        m.submit().join()
        assertTrue(m.state.value.reasonMissing)
        assertTrue(fake.requestsTo("PATCH", path).isEmpty())
        m.setReason("x")
        assertFalse(m.state.value.reasonMissing)
        m.setReason("y".repeat(600))
        assertEquals(500, m.state.value.reason.length)
    }

    @Test fun `sends the DurationBody and closes`() = runBlocking {
        fake.on("PATCH", path, Answer.ok(appt(version = 4)))
        val r = Run()
        r.ready().submit().join()
        val body = bodies().single()
        assertTrue(body, """"duration_minutes":75""" in body && """"expected_version":3""" in body)
        assertTrue(body, """"confirmed":true""" in body && """"reason":"longer warm-up"""" in body)
        assertFalse(body, "overlap_confirmation" in body)
        assertTrue(r.model.state.value.done)
        assertEquals(1, r.done.size)
    }

    @Test fun `network retry reuses the key`() = runBlocking {
        fake.on("PATCH", path, Answer.NetworkFailure, Answer.ok(appt(version = 4)))
        val m = Run().ready()
        m.submit().join()
        assertNotNull(m.state.value.error)
        assertFalse(m.state.value.done)
        m.submit().join()
        assertTrue(m.state.value.done)
        assertEquals(2, keys().size)
        assertEquals(1, keys().distinct().size)
    }

    @Test fun `overlap resend carries the token with a new key`() = runBlocking {
        fake.on("PATCH", path, Answer.problem(409, "MEMBER_OVERLAP_CONFIRMATION_REQUIRED", overlapExtra), Answer.ok(appt(version = 4)))
        val m = Run().ready()
        m.submit().join()
        val step = m.state.value.overlap
        assertEquals("tok-1", step?.token)
        assertEquals(1, step?.conflicts?.size)
        assertFalse(m.state.value.done)
        m.confirmOverlap().join()
        assertTrue(m.state.value.done)
        assertNull(m.state.value.overlap)
        assertTrue(bodies()[1], """"overlap_confirmation":"tok-1"""" in bodies()[1])
        assertNotEquals(keys()[0], keys()[1])
    }

    @Test fun `a dropped overlap resend keeps its key for the next press`() = runBlocking {
        fake.on(
            "PATCH", path,
            Answer.problem(409, "MEMBER_OVERLAP_CONFIRMATION_REQUIRED", overlapExtra), Answer.NetworkFailure, Answer.ok(appt(version = 4)),
        )
        val m = Run().ready()
        m.submit().join()
        m.confirmOverlap().join()
        assertNotNull(m.state.value.overlap)
        m.confirmOverlap().join()
        assertTrue(m.state.value.done)
        assertEquals(3, keys().size)
        assertNotEquals(keys()[0], keys()[1])
        assertEquals(keys()[1], keys()[2])
    }

    @Test fun `a slot error keeps the window with the reason`() = runBlocking {
        fake.on("PATCH", path, Answer.problem(409, "SLOT_UNAVAILABLE"))
        val r = Run()
        r.ready().submit().join()
        val s = r.model.state.value
        assertEquals("SLOT_UNAVAILABLE", s.error)
        assertEquals(" longer warm-up ", s.reason)
        assertEquals(75, s.minutes)
        assertFalse(s.done)
        assertEquals(0, r.reloads)
    }

    @Test fun `version conflict reloads and the next press sends the new version`() = runBlocking {
        fake.on("PATCH", path, Answer.problem(409, "VERSION_CONFLICT"), Answer.ok(appt(version = 6)))
        val r = Run(reload = { parse(appt(version = 5, actions = """["duration","cancel"]""", startsAt = start)) })
        r.ready().submit().join()
        assertEquals(1, r.reloads)
        assertEquals("VERSION_CONFLICT", r.model.state.value.error)
        assertEquals(" longer warm-up ", r.model.state.value.reason)
        assertFalse(r.model.state.value.done)
        assertEquals(1, bodies().size)
        r.model.submit().join()
        assertTrue(bodies()[1], """"expected_version":5""" in bodies()[1])
        assertNotEquals(keys()[0], keys()[1])
        assertTrue(r.model.state.value.done)
    }

    @Test fun `a conflict that ends the action closes the window`() = runBlocking {
        fake.on("PATCH", path, Answer.problem(409, "VERSION_CONFLICT"))
        val r = Run(reload = { parse(appt(version = 5, actions = """["cancel"]""", startsAt = start)) })
        r.ready().submit().join()
        assertTrue(r.model.state.value.done)
        assertEquals(listOf<Appointment?>(null), r.done)
    }

    @Test fun `success shows the duration feedback and bumps the version`() = runBlocking {
        fake.on("PATCH", path, Answer.ok(appt(version = 4)))
        val r = Run()
        val event = async(start = CoroutineStart.UNDISPATCHED) { AppointmentChanges.events.first() }
        r.ready().submit().join()
        assertEquals("a1", event.await())
        assertEquals(K.FEEDBACK_DURATION, Feedback.message.value)
        assertEquals(4, r.done.single()?.version)
        assertEquals(4, r.shown.version)
    }

    @Test fun `a conflict takes the new server length as the base`() = runBlocking {
        fake.on("PATCH", path, Answer.problem(409, "VERSION_CONFLICT"))
        // Someone made it 90 minutes meanwhile; this window had stepped from 60 to 75.
        val r = Run(reload = { parse(appt(version = 5, actions = """["duration","cancel"]""", startsAt = start, duration = 90)) })
        r.ready().submit().join()
        assertEquals(90, r.model.state.value.base)
        assertEquals(75, r.model.state.value.minutes)
        assertTrue("75 is now a change from 90", r.model.state.value.changed)
        r.model.more()
        assertEquals(90, r.model.state.value.minutes)
        assertFalse("stepping back to the new length is no change", r.model.state.value.changed)
        r.model.less()
        assertTrue("stepping away enables confirm again", r.model.state.value.changed)
    }

    @Test fun `a conflict whose reload failed keeps the old base`() = runBlocking {
        fake.on("PATCH", path, Answer.problem(409, "VERSION_CONFLICT"))
        val r = Run()
        r.ready().submit().join()
        assertEquals(1, r.reloads)
        assertEquals(60, r.model.state.value.base)
    }

    @Test fun `after a dropped connection a changed length or a changed reason makes a new key and sends what is shown`() = runBlocking {
        fake.on("PATCH", path, Answer.NetworkFailure, Answer.NetworkFailure, Answer.NetworkFailure, Answer.ok(appt(version = 4)))
        val m = Run().ready()
        m.submit().join()
        m.more() // 90 minutes
        m.submit().join()
        m.setReason("a different reason")
        m.submit().join()
        // No edit before this press: the same key goes again.
        m.submit().join()
        val k = keys()
        assertEquals(4, k.size)
        assertNotEquals(k[0], k[1])
        assertTrue(bodies()[1], """"duration_minutes":90""" in bodies()[1])
        assertNotEquals(k[1], k[2])
        assertTrue(bodies()[2], """"reason":"a different reason"""" in bodies()[2])
        assertEquals(k[2], k[3])
        assertTrue(m.state.value.done)
    }
}
