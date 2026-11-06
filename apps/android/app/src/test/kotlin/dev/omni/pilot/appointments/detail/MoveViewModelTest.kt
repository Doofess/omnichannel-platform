package dev.omni.pilot.appointments.detail

import dev.omni.pilot.appointments.member.awaitUntil
import kotlinx.coroutines.launch
import kotlinx.coroutines.Dispatchers
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.appointments.detail.DetailFixtures.PATH
import dev.omni.pilot.appointments.detail.DetailFixtures.appt
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.query
import dev.omni.pilot.appointments.member.MemberFixtures.start
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.ui.Feedback
import java.time.LocalDate
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class MoveViewModelTest {
    private val fake = FakeApi()
    private val availability = "/branches/b1/availability"
    private val move = "$PATH/move"
    private val today = LocalDate.of(2026, 11, 1)
    private val monday = LocalDate.of(2026, 11, 2)

    // 09:00 and 10:00 on Monday 2 November (UTC+2).
    private val mon9 = "2026-11-02T07:00:00.000Z"
    private val mon10 = "2026-11-02T08:00:00.000Z"

    private val overlapExtra =
        """"overlap_confirmation":"tok-1","conflicts":[{"appointment_id":"x1","starts_at":"2026-11-02T07:00:00Z","ends_at":"2026-11-02T08:00:00Z"}]"""

    @Before fun clean() = Feedback.clear()

    private fun program() {
        fake.on("GET", PATH, Answer.ok(appt(version = 3)))
        fake.on("GET", availability, Answer.ok(MemberFixtures.availability(listOf(start(mon9), start(mon10)))))
    }

    private fun vm(keys: Iterator<String> = generateSequence(1) { it + 1 }.map { "key-$it" }.iterator()) =
        MoveViewModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.me), "a1",
            newKey = { keys.next() }, today = { today },
        )

    /** Loaded, the 09:00 time chosen, a reason typed and the confirm window open. */
    private suspend fun ready(vm: MoveViewModel): MoveViewModel {
        vm.load()
        vm.choose(vm.state.value.starts.getValue(monday).first())
        vm.setReason("  room is closed ")
        vm.openConfirm()
        return vm
    }

    private fun keys() = fake.requestsTo("POST", move).map { it.headers["idempotency-key"] }

    @Test fun `availability excludes the appointment itself`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        val q = query(fake.requestsTo("GET", availability).single().query)
        assertEquals("a1", q["exclude_appointment_id"])
        assertEquals("60", q["duration_minutes"])
        assertEquals("s1", q["provider_staff_id"])
        assertEquals("t1", q["appointment_type_id"])
        assertFalse("a moved session keeps its credit: no member", q.containsKey("member_id"))
        val s = vm.state.value
        assertEquals(monday, s.day)
        assertEquals(listOf(mon9, mon10), s.starts.getValue(monday).map { it.starts_at })
    }

    @Test fun `reason is required`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        vm.choose(vm.state.value.starts.getValue(monday).first())
        vm.setReason("   ")
        vm.openConfirm()
        assertNull(vm.state.value.confirm)
        assertTrue(vm.state.value.reasonMissing)
        assertTrue(fake.requestsTo("POST", move).isEmpty())
        vm.setReason("away")
        assertFalse("the line clears as it is filled in", vm.state.value.reasonMissing)
        vm.openConfirm()
        assertEquals(MoveStep.Summary, vm.state.value.confirm)
    }

    @Test fun `a time is required`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        vm.setReason("away")
        vm.openConfirm()
        assertNull(vm.state.value.confirm)
        assertTrue(vm.state.value.timeMissing)
    }

    @Test fun `move sends the time, version, confirmed and the trimmed reason`() = runBlocking {
        program()
        fake.on("POST", move, Answer.ok(appt(version = 4, startsAt = mon9, endsAt = mon10)))
        val vm = ready(vm())
        val event = async(start = CoroutineStart.UNDISPATCHED) { AppointmentChanges.events.first() }
        vm.confirm()
        val body = fake.requestsTo("POST", move).single().body
        assertTrue(body, """"starts_at":"$mon9"""" in body)
        assertTrue(body, """"expected_version":3""" in body)
        assertTrue(body, """"confirmed":true""" in body)
        assertTrue(body, """"reason":"room is closed"""" in body)
        assertFalse(body, "overlap_confirmation" in body)
        assertEquals("a1", event.await())
        assertEquals(K.FEEDBACK_MOVED, Feedback.message.value)
        assertEquals(4, vm.state.value.done?.version)
    }

    @Test fun `a retried move reuses its key`() = runBlocking {
        program()
        fake.on("POST", move, Answer.NetworkFailure, Answer.NetworkFailure, Answer.ok(appt(version = 4)))
        val vm = ready(vm())
        vm.confirm()
        assertEquals(MoveStep.Summary, vm.state.value.confirm)
        vm.confirm()
        vm.confirm()
        val sent = keys()
        assertEquals(3, sent.size)
        assertEquals(1, sent.toSet().size)
    }

    @Test fun `after a 500 the same key goes again, the window stays open and nothing is read again`() = runBlocking {
        program()
        fake.on("POST", move, Answer.problem(500, "INTERNAL"), Answer.ok(appt(version = 4)))
        val vm = ready(vm())
        val reads = fake.requestsTo("GET", PATH).size
        val times = fake.requestsTo("GET", availability).size
        vm.confirm()
        val s = vm.state.value
        assertEquals("INTERNAL", s.error)
        assertEquals(MoveStep.Summary, s.confirm)
        assertEquals(mon9, s.chosen?.starts_at)
        assertEquals(reads, fake.requestsTo("GET", PATH).size)
        assertEquals(times, fake.requestsTo("GET", availability).size)
        vm.confirm()
        val sent = keys()
        assertEquals(2, sent.size)
        assertEquals(sent[0], sent[1])
        assertEquals(4, vm.state.value.done?.version)
    }

    @Test fun `after OPERATION_IN_PROGRESS the same key goes again`() = runBlocking {
        program()
        fake.on("POST", move, Answer.problem(409, "OPERATION_IN_PROGRESS"), Answer.ok(appt(version = 4)))
        val vm = ready(vm())
        vm.confirm()
        assertEquals(MoveStep.Summary, vm.state.value.confirm)
        vm.confirm()
        val sent = keys()
        assertEquals(2, sent.size)
        assertEquals(sent[0], sent[1])
    }

    @Test fun `a changed reason under a kept key is a new move with a new key`() = runBlocking {
        program()
        fake.on("POST", move, Answer.problem(500, "INTERNAL"), Answer.ok(appt(version = 4)))
        val vm = ready(vm())
        vm.confirm()
        vm.setReason("another reason")
        vm.confirm()
        val sent = keys()
        assertEquals(2, sent.size)
        assertNotEquals(sent[0], sent[1])
        assertTrue(fake.requestsTo("POST", move)[1].body, "another reason" in fake.requestsTo("POST", move)[1].body)
    }

    @Test fun `a newer version read while the window stays open is sent under a new key`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(version = 3)), Answer.ok(appt(version = 4)))
        fake.on("GET", availability, Answer.ok(MemberFixtures.availability(listOf(start(mon9), start(mon10)))))
        fake.on("POST", move, Answer.problem(502, "BAD_GATEWAY"), Answer.ok(appt(version = 5)))
        val vm = ready(vm())
        vm.confirm()
        assertEquals(MoveStep.Summary, vm.state.value.confirm)
        // A screen that is made again reads the appointment again; the chosen time is still offered, so the window stays.
        vm.load()
        assertEquals(4, vm.state.value.appt?.version)
        assertEquals(MoveStep.Summary, vm.state.value.confirm)
        vm.confirm()
        val posts = fake.requestsTo("POST", move)
        assertEquals(2, posts.size)
        assertTrue(posts[0].body, """"expected_version":3""" in posts[0].body)
        assertTrue(posts[1].body, """"expected_version":4""" in posts[1].body)
        assertNotEquals("another body needs another key", posts[0].headers["idempotency-key"], posts[1].headers["idempotency-key"])
    }

    @Test fun `version conflict reloads and keeps the reason and time`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(version = 3)), Answer.ok(appt(version = 4)))
        fake.on("GET", availability, Answer.ok(MemberFixtures.availability(listOf(start(mon9), start(mon10)))))
        fake.on("POST", move, Answer.problem(409, "VERSION_CONFLICT"), Answer.ok(appt(version = 5)))
        val vm = ready(vm())
        vm.confirm()
        assertEquals("the appointment was read again", 2, fake.requestsTo("GET", PATH).size)
        assertEquals("nothing was resent with the stale version", 1, fake.requestsTo("POST", move).size)
        val s = vm.state.value
        assertEquals(4, s.appt?.version)
        assertEquals("  room is closed ", s.reason)
        assertEquals(mon9, s.chosen?.starts_at)
        assertEquals("VERSION_CONFLICT", s.error)
        assertEquals(MoveStep.Summary, s.confirm)
        // The next press sends the new version, under a new key.
        vm.confirm()
        val posts = fake.requestsTo("POST", move)
        assertEquals(2, posts.size)
        assertTrue(posts[0].body, """"expected_version":3""" in posts[0].body)
        assertTrue(posts[1].body, """"expected_version":4""" in posts[1].body)
        assertTrue(posts[1].body, """"starts_at":"$mon9"""" in posts[1].body)
        assertNotEquals(posts[0].headers["idempotency-key"], posts[1].headers["idempotency-key"])
    }

    @Test fun `a failed reload after a conflict does not send the stale version`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(version = 3)), Answer.NetworkFailure)
        fake.on("GET", availability, Answer.ok(MemberFixtures.availability(listOf(start(mon9), start(mon10)))))
        fake.on("POST", move, Answer.problem(409, "VERSION_CONFLICT"), Answer.ok(appt(version = 5)))
        val vm = ready(vm())
        vm.confirm()
        vm.confirm()
        assertEquals(1, fake.requestsTo("POST", move).size)
        assertEquals(mon9, vm.state.value.chosen?.starts_at)
    }

    @Test fun `a press that had to read the appointment again only reads, the next one sends`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(version = 3)), Answer.NetworkFailure, Answer.ok(appt(version = 4)))
        fake.on("GET", availability, Answer.ok(MemberFixtures.availability(listOf(start(mon9), start(mon10)))))
        fake.on("POST", move, Answer.problem(409, "VERSION_CONFLICT"), Answer.ok(appt(version = 5)))
        val vm = ready(vm())
        vm.confirm()
        // The reload failed. This press reads again, shows the new version and sends nothing.
        vm.confirm()
        assertEquals(1, fake.requestsTo("POST", move).size)
        assertEquals(4, vm.state.value.appt?.version)
        assertFalse(vm.state.value.busy)
        assertEquals("the person is told it changed", "VERSION_CONFLICT", vm.state.value.error)
        // The next press sends it, and the note goes.
        vm.confirm()
        assertNull(vm.state.value.error)
        val posts = fake.requestsTo("POST", move)
        assertEquals(2, posts.size)
        assertTrue(posts[1].body, """"expected_version":4""" in posts[1].body)
    }

    @Test fun `overlap asks and resends with the token`() = runBlocking {
        program()
        fake.on("POST", move, Answer.problem(409, "MEMBER_OVERLAP_CONFIRMATION_REQUIRED", overlapExtra), Answer.ok(appt(version = 4)))
        val vm = ready(vm())
        vm.confirm()
        val step = vm.state.value.confirm as MoveStep.Overlap
        assertEquals("tok-1", step.token)
        assertEquals(listOf("x1"), step.conflicts.map { it.appointment_id })
        assertFalse("the first send carries no token", "overlap_confirmation" in fake.requestsTo("POST", move).single().body)
        vm.confirmOverlap()
        val posts = fake.requestsTo("POST", move)
        assertEquals(2, posts.size)
        assertTrue(posts[1].body, """"overlap_confirmation":"tok-1"""" in posts[1].body)
        assertNotEquals("the token makes it another intent", posts[0].headers["idempotency-key"], posts[1].headers["idempotency-key"])
        assertEquals(4, vm.state.value.done?.version)
    }

    @Test fun `a taken time clears the choice and reloads the times`() = runBlocking {
        program()
        fake.on("POST", move, Answer.problem(409, "SLOT_UNAVAILABLE"))
        val vm = ready(vm())
        vm.confirm()
        val s = vm.state.value
        assertNull(s.chosen)
        assertNull(s.confirm)
        assertEquals("SLOT_UNAVAILABLE", s.error)
        assertEquals(2, fake.requestsTo("GET", availability).size)
        assertEquals("the reason stays", "  room is closed ", s.reason)
    }

    @Test fun `not found is gone`() = runBlocking {
        fake.on("GET", PATH, Answer.problem(404, "NOT_FOUND"))
        val vm = vm()
        vm.load()
        assertTrue(vm.state.value.gone)
    }

    @Test fun `weeks page forward and back only to the present`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        assertFalse(vm.state.value.canPrev)
        vm.nextWeek()
        assertEquals(LocalDate.of(2026, 11, 8), vm.state.value.shown)
        assertTrue(vm.state.value.canPrev)
        vm.prevWeek()
        assertEquals(today, vm.state.value.shown)
    }

    @Test fun `move mode still sends exclude and no provider`() = runBlocking {
        program()
        fake.on("POST", move, Answer.ok(appt(version = 4)))
        val vm = ready(vm())
        vm.confirm()
        val asked = query(fake.requestsTo("GET", availability).first().query)
        assertEquals("s1", asked["provider_staff_id"])
        assertEquals("a1", asked["exclude_appointment_id"])
        assertTrue("both draft and published starts are offered", vm.state.value.starts.getValue(monday).size == 2)
        assertTrue(fake.requestsTo("GET", "/branches/b1/providers").isEmpty())
        val body = fake.requestsTo("POST", move).single().body
        assertFalse(body, "provider_staff_id" in body)
        assertEquals(K.FEEDBACK_MOVED, Feedback.message.value)
    }

    @Test fun `a move that is out finishes, and shows its note, when the scope that launched it is cancelled`() = runBlocking {
        program()
        fake.on("POST", move, Answer.ok(appt(version = 4, startsAt = mon9, endsAt = mon10)))
        val vm = ready(vm())
        val hold = fake.hold("POST", move)
        val job = kotlinx.coroutines.CoroutineScope(Dispatchers.Default).launch { vm.confirm() }
        awaitUntil { hold.isReached }
        job.cancel()
        hold.release()
        awaitUntil { vm.state.value.done != null && !vm.state.value.busy }
        assertEquals(4, vm.state.value.done?.version)
        assertEquals(K.FEEDBACK_MOVED, Feedback.message.value)
    }
}
