package dev.omni.pilot.appointments.detail

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.appointments.detail.DetailFixtures.PATH
import dev.omni.pilot.appointments.detail.DetailFixtures.appt
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.member.MemberFixtures.query
import dev.omni.pilot.appointments.member.MemberFixtures.start
import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.ui.Feedback
import java.time.Instant
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class HandoffViewModelTest {
    private val fake = FakeApi()
    private val availability = "/branches/b1/availability"
    private val providers = "/branches/b1/providers"
    private val move = "$PATH/move"
    private val today = LocalDate.of(2026, 11, 1)
    private val monday = LocalDate.of(2026, 11, 2)

    // 09:00 and 10:00 on Monday 2 November (UTC+2).
    private val mon9 = "2026-11-02T07:00:00.000Z"
    private val mon10 = "2026-11-02T08:00:00.000Z"

    // 09:00 on Tuesday 10 November: the week after this one.
    private val tue10Nov = "2026-11-10T07:00:00.000Z"

    private val overlapExtra =
        """"overlap_confirmation":"tok-1","conflicts":[{"appointment_id":"x1","starts_at":"2026-11-02T07:00:00Z","ends_at":"2026-11-02T08:00:00Z"}]"""

    @Before fun clean() = Feedback.clear()

    private fun prov(id: String, name: String, enabled: Boolean = true) =
        """{"id":"$id","display_name":"$name","provider_profiles":[{"id":"pp-$id","branch_id":"b1","kind":"trainer","enabled":$enabled}]}"""

    /** The appointment (with s1), three trainers (s1 is the current one, s3 is switched off) and a draft plus a published time. */
    private fun program() {
        fake.on("GET", PATH, Answer.ok(appt(version = 3)))
        fake.on("GET", providers, page(listOf(prov("s1", "Noa"), prov("s2", "Eli"), prov("s3", "Off", enabled = false))))
        fake.on("GET", availability, Answer.ok(MemberFixtures.availability(listOf(start(mon9, "draft"), start(mon10)))))
    }

    private fun vm(keys: Iterator<String> = generateSequence(1) { it + 1 }.map { "key-$it" }.iterator()) =
        MoveViewModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meStaff(ActingRole.manager)), "a1", MoveMode.Handoff,
            newKey = { keys.next() }, today = { today },
        )

    /** Loaded, Eli picked, the 10:00 time chosen, a reason typed and the confirm window open. */
    private suspend fun ready(vm: MoveViewModel): MoveViewModel {
        vm.load()
        vm.pickTrainer("s2")
        vm.choose(vm.state.value.starts.getValue(monday).first())
        vm.setReason("  covering a trip ")
        vm.openConfirm()
        return vm
    }

    private fun keys() = fake.requestsTo("POST", move).map { it.headers["idempotency-key"] }

    /** The instant of a start object, read as JSON. */
    private fun startOf(startJson: String): Instant =
        Instant.parse(Json.parseToJsonElement(startJson).jsonObject.getValue("starts_at").jsonPrimitive.content)

    private fun days(q: Map<String, String>) = ChronoUnit.DAYS.between(Instant.parse(q.getValue("from")), Instant.parse(q.getValue("to")))

    @Test fun `lists enabled trainers other than the current provider`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        val s = vm.state.value
        assertEquals(listOf("s2"), s.trainers.map { it.id })
        assertTrue(s.trainersLoaded)
        assertEquals("trainer", query(fake.requestsTo("GET", providers).single().query)["kind"])
        assertTrue("no times are read before a trainer is picked", fake.requestsTo("GET", availability).isEmpty())
        assertNull(s.target)
    }

    @Test fun `handoff asks the new trainer without member or exclude`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        vm.pickTrainer("s2")
        val asked = fake.requestsTo("GET", availability).map { query(it.query) }
        assertTrue(asked.size >= 2)
        for (q in asked) {
            assertEquals("s2", q["provider_staff_id"])
            assertEquals("t1", q["appointment_type_id"])
            assertEquals("60", q["duration_minutes"])
            assertFalse(q.containsKey("member_id"))
            assertFalse(q.containsKey("exclude_appointment_id"))
        }
        // The probe covers today ... today + 29.
        val range = JerusalemTime.rangeOf(today, today.plusDays(29))
        val probe = asked.first()
        assertEquals(range.from, probe["from"])
        assertEquals(range.to, probe["to"])
        assertEquals(30, days(probe))
        assertEquals("Eli", vm.state.value.target?.display_name)
    }

    @Test fun `handoff offers published starts only`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        vm.pickTrainer("s2")
        assertEquals(listOf(mon10), vm.state.value.starts.getValue(monday).map { it.starts_at })
        assertTrue(vm.state.value.timesLoaded)
    }

    @Test fun `needs a trainer, a time and a reason`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        vm.openConfirm()
        var s = vm.state.value
        assertNull(s.confirm)
        assertTrue(s.targetMissing)
        assertTrue(s.reasonMissing)
        assertFalse("a time is asked for once a trainer is picked", s.timeMissing)
        vm.pickTrainer("s2")
        assertFalse(vm.state.value.targetMissing)
        vm.openConfirm()
        s = vm.state.value
        assertNull(s.confirm)
        assertTrue(s.timeMissing)
        vm.choose(s.starts.getValue(monday).first())
        assertFalse(vm.state.value.timeMissing)
        vm.setReason("  ")
        vm.openConfirm()
        assertNull(vm.state.value.confirm)
        assertTrue(vm.state.value.reasonMissing)
        vm.setReason("x")
        vm.openConfirm()
        assertEquals(MoveStep.Summary, vm.state.value.confirm)
        assertFalse(vm.state.value.targetMissing)
        assertTrue(fake.requestsTo("POST", move).isEmpty())
    }

    @Test fun `another trainer clears the time and starts a new intent`() = runBlocking {
        program()
        fake.on("POST", move, Answer.ok(appt(version = 4)))
        val vm = ready(vm())
        assertEquals(MoveStep.Summary, vm.state.value.confirm)
        vm.pickTrainer("s2")
        assertNull(vm.state.value.chosen)
        vm.choose(vm.state.value.starts.getValue(monday).first())
        vm.openConfirm()
        vm.confirm()
        assertEquals(1, keys().size)
        assertEquals("key-2", keys().single())
    }

    @Test fun `sends provider_staff_id and the version, then goes back`() = runBlocking {
        program()
        fake.on("POST", move, Answer.ok(appt(version = 4)))
        val vm = ready(vm())
        val event = async(start = CoroutineStart.UNDISPATCHED) { AppointmentChanges.events.first() }
        vm.confirm()
        val body = fake.requestsTo("POST", move).single().body
        assertTrue(body, """"provider_staff_id":"s2"""" in body)
        assertTrue(body, """"starts_at":"$mon10"""" in body)
        assertTrue(body, """"expected_version":3""" in body)
        assertTrue(body, """"confirmed":true""" in body)
        assertTrue(body, """"reason":"covering a trip"""" in body)
        assertFalse(body, "overlap_confirmation" in body)
        assertEquals("a1", event.await())
        assertEquals(4, vm.state.value.done?.version)
    }

    @Test fun `feedback names the new trainer`() = runBlocking {
        program()
        fake.on("POST", move, Answer.ok(appt(version = 4)))
        val vm = ready(vm())
        vm.confirm()
        assertEquals(K.FEEDBACK_HANDED_OFF, Feedback.message.value)
        assertEquals("Eli", Feedback.note.value!!.args["name"])
    }

    @Test fun `handoff network retry reuses the key`() = runBlocking {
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

    @Test fun `handoff OUTSIDE_AVAILABILITY clears the time and rereads`() = runBlocking {
        program()
        fake.on("POST", move, Answer.problem(409, "OUTSIDE_AVAILABILITY"))
        val vm = ready(vm())
        val before = fake.requestsTo("GET", availability).size
        vm.confirm()
        val s = vm.state.value
        assertNull(s.chosen)
        assertNull(s.confirm)
        assertEquals("OUTSIDE_AVAILABILITY", s.error)
        assertEquals("the trainer stays", "s2", s.target?.id)
        assertEquals("the reason stays", "  covering a trip ", s.reason)
        assertTrue(fake.requestsTo("GET", availability).size > before)
        assertTrue(fake.requestsTo("GET", availability).map { query(it.query) }.all { "exclude_appointment_id" !in it })
    }

    @Test fun `overlap resend carries the token with a new key`() = runBlocking {
        program()
        fake.on("POST", move, Answer.problem(409, "MEMBER_OVERLAP_CONFIRMATION_REQUIRED", overlapExtra), Answer.ok(appt(version = 4)))
        val vm = ready(vm())
        vm.confirm()
        val step = vm.state.value.confirm as MoveStep.Overlap
        assertEquals("tok-1", step.token)
        vm.confirmOverlap()
        val posts = fake.requestsTo("POST", move)
        assertEquals(2, posts.size)
        assertFalse("overlap_confirmation" in posts[0].body)
        assertTrue(posts[1].body, """"overlap_confirmation":"tok-1"""" in posts[1].body)
        assertTrue(posts[1].body, """"provider_staff_id":"s2"""" in posts[1].body)
        assertNotEquals(posts[0].headers["idempotency-key"], posts[1].headers["idempotency-key"])
        assertEquals(4, vm.state.value.done?.version)
    }

    @Test fun `handoff conflict closes when handoff is no longer allowed`() = runBlocking {
        program()
        fake.on("GET", PATH, Answer.ok(appt(version = 3)), Answer.ok(appt(version = 4, actions = """["cancel"]""")))
        fake.on("POST", move, Answer.problem(409, "VERSION_CONFLICT"))
        val vm = ready(vm())
        vm.confirm()
        val s = vm.state.value
        assertEquals(4, s.appt?.version)
        assertNull("the window closes: the appointment can no longer be handed off", s.confirm)
        assertEquals("the reason stays", "  covering a trip ", s.reason)
        assertEquals(1, fake.requestsTo("POST", move).size)
    }

    @Test fun `handoff conflict keeps the window while handoff is still allowed`() = runBlocking {
        program()
        fake.on("GET", PATH, Answer.ok(appt(version = 3)), Answer.ok(appt(version = 4)))
        fake.on("POST", move, Answer.problem(409, "VERSION_CONFLICT"), Answer.ok(appt(version = 5)))
        val vm = ready(vm())
        vm.confirm()
        assertEquals(MoveStep.Summary, vm.state.value.confirm)
        vm.confirm()
        val posts = fake.requestsTo("POST", move)
        assertEquals(2, posts.size)
        assertTrue(posts[1].body, """"expected_version":4""" in posts[1].body)
    }

    @Test fun `opens on the first week with a published time`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(version = 3)))
        fake.on("GET", providers, page(listOf(prov("s2", "Eli"))))
        // The probe (30 days) finds a draft this week and a published time next week; a week read returns what falls in it.
        fake.on("GET", availability) { r ->
            val q = query(r.query)
            val all = listOf(start(mon9, "draft"), start(tue10Nov))
            val from = Instant.parse(q.getValue("from"))
            val to = Instant.parse(q.getValue("to"))
            Answer.ok(MemberFixtures.availability(all.filter { s -> startOf(s).let { it >= from && it < to } }))
        }
        val vm = vm()
        vm.load()
        vm.pickTrainer("s2")
        val s = vm.state.value
        assertTrue(s.jumped)
        assertFalse(s.noneSoon)
        assertEquals(LocalDate.of(2026, 11, 10), s.day)
        assertTrue(LocalDate.of(2026, 11, 10) in JerusalemTime.weekOf(s.shown!!))
        assertEquals(listOf(tue10Nov), s.starts.getValue(LocalDate.of(2026, 11, 10)).map { it.starts_at })
        // Paging by hand takes the banner away.
        vm.nextWeek()
        assertFalse(vm.state.value.jumped)
    }

    @Test fun `a first week that is this week is not a jump`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        vm.pickTrainer("s2")
        assertFalse(vm.state.value.jumped)
        assertFalse(vm.state.value.noneSoon)
    }

    @Test fun `says so when nothing is free in the coming month`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(version = 3)))
        fake.on("GET", providers, page(listOf(prov("s2", "Eli"))))
        fake.on("GET", availability, Answer.ok(MemberFixtures.availability(listOf(start(mon9, "draft")))))
        val vm = vm()
        vm.load()
        vm.pickTrainer("s2")
        val s = vm.state.value
        assertTrue(s.noneSoon)
        assertFalse(s.jumped)
        assertTrue(s.timesLoaded)
        assertTrue(s.starts.isEmpty())
    }

    @Test fun `a conflict reads the trainers again and drops a pick who is no longer on offer`() = runBlocking {
        program()
        fake.on("GET", PATH, Answer.ok(appt(version = 3)), Answer.ok(appt(version = 4)))
        // Meanwhile Eli was switched off: the second read of the trainers no longer lists him.
        fake.on(
            "GET", providers,
            page(listOf(prov("s1", "Noa"), prov("s2", "Eli"), prov("s3", "Off", enabled = false))),
            page(listOf(prov("s1", "Noa"), prov("s2", "Eli", enabled = false))),
        )
        fake.on("POST", move, Answer.problem(409, "VERSION_CONFLICT"))
        val vm = ready(vm())
        vm.confirm()
        val s = vm.state.value
        assertEquals("the trainer list is read again with the appointment", 2, fake.requestsTo("GET", providers).size)
        assertEquals(4, s.appt?.version)
        assertTrue(s.trainers.isEmpty())
        assertNull("the pick is gone with its place on the list", s.target)
        assertNull("so is the window", s.confirm)
        vm.pickTrainer("s2")
        assertNull("he cannot be picked again", vm.state.value.target)
        assertEquals(1, fake.requestsTo("POST", move).size)
    }

    @Test fun `a conflict whose trainer read fails sends nothing until both are read`() = runBlocking {
        program()
        fake.on("GET", PATH, Answer.ok(appt(version = 3)), Answer.ok(appt(version = 4)))
        fake.on(
            "GET", providers,
            page(listOf(prov("s1", "Noa"), prov("s2", "Eli"))),
            Answer.problem(500, "INTERNAL"),
            page(listOf(prov("s1", "Noa"), prov("s2", "Eli"))),
        )
        fake.on("POST", move, Answer.problem(409, "VERSION_CONFLICT"), Answer.ok(appt(version = 5)))
        val vm = ready(vm())
        vm.confirm()
        assertEquals("the window stays", MoveStep.Summary, vm.state.value.confirm)
        vm.confirm()
        // The second press read both again (the trainers now answered) and sent nothing; the third sends.
        assertEquals(3, fake.requestsTo("GET", providers).size)
        assertEquals(1, fake.requestsTo("POST", move).size)
        vm.confirm()
        val posts = fake.requestsTo("POST", move)
        assertEquals(2, posts.size)
        assertTrue(posts[1].body, """"expected_version":4""" in posts[1].body)
    }

    @Test fun `paging the week takes the none-soon line away`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(version = 3)))
        fake.on("GET", providers, page(listOf(prov("s2", "Eli"))))
        fake.on("GET", availability, Answer.ok(MemberFixtures.availability(emptyList())))
        val vm = vm()
        vm.load()
        vm.pickTrainer("s2")
        assertTrue(vm.state.value.noneSoon)
        vm.nextWeek()
        assertFalse(vm.state.value.noneSoon)
    }

    @Test fun `a trainer dropped while his times are being read gets no times written`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        vm.pickTrainer("s2")
        // The next week of Eli's times is out when the list is read again and no longer has him.
        val hold = fake.hold("GET", availability)
        val paging = async(Dispatchers.Default) { vm.nextWeek() }
        awaitUntil { hold.isReached }
        fake.on("GET", providers, page(listOf(prov("s1", "Noa"))))
        vm.load()
        assertNull(vm.state.value.target)
        hold.release()
        paging.await()
        val s = vm.state.value
        assertNull("the dropped trainer stays dropped", s.target)
        assertTrue("his late times were not written", s.starts.isEmpty())
        assertFalse(s.timesLoaded)
    }
}
