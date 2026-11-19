package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.SeriesWriteResult
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.hebrew
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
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

class SeriesFormViewModelTest {
    private val fake = FakeApi()
    private val memberPath = "/branches/b1/members/m1"
    private val he = StringContext(Lang.he, Form.slash)

    private fun program(member: String = MemberPageFixtures.json(), vararg series: String) {
        fake.on("GET", memberPath, FakeAnswer.ok(member))
        StandingFixtures.program(fake, *series)
    }

    private fun vm(role: ActingRole = ActingRole.trainer, seriesId: String? = null, me: Me = MemberFixtures.meFor(role)) =
        SeriesFormViewModel(fake.api, ActingContext(fake.api, "b1", role, me), appScope(), "m1", seriesId)

    private fun posted(method: String = "POST", path: String = StandingFixtures.SERIES, i: Int = 0): JsonObject =
        Json.parseToJsonElement(fake.requestsTo(method, path)[i].body).jsonObject

    private fun result(json: String): SeriesWriteResult =
        OmniJson.json.decodeFromString(SeriesWriteResult.serializer(), json)

    private fun SeriesFormViewModel.fill(row: Int, day: Int, time: String) {
        setWeekday(row, day)
        setTime(row, time)
    }

    @Test fun `creates with the type and slots, and a trainer may leave the reason empty`() = runBlocking {
        program()
        fake.on("POST", StandingFixtures.SERIES, StandingFixtures.written())
        val v = vm()
        v.load()
        assertEquals(listOf("t1"), v.state.value.types.map { it.id })
        v.fill(0, 0, "19:00")
        v.stepMinutes(0, 15)
        v.addRow()
        v.fill(1, 3, "06:30")
        assertTrue(v.save())
        val body = posted()
        assertEquals("m1", body["member_id"]!!.jsonPrimitive.content)
        assertEquals("t1", body["appointment_type_id"]!!.jsonPrimitive.content)
        assertFalse(body.containsKey("reason"))
        val slots = body["slots"]!!.jsonArray
        assertEquals(0, slots[0].jsonObject["weekday"]!!.jsonPrimitive.int)
        assertEquals("19:00", slots[0].jsonObject["local_time"]!!.jsonPrimitive.content)
        assertEquals(75, slots[0].jsonObject["duration_minutes"]!!.jsonPrimitive.int)
        assertEquals(3, slots[1].jsonObject["weekday"]!!.jsonPrimitive.int)
        assertEquals("06:30", slots[1].jsonObject["local_time"]!!.jsonPrimitive.content)
        assertEquals(60, slots[1].jsonObject["duration_minutes"]!!.jsonPrimitive.int)
        assertNotNull(v.state.value.result)
    }

    @Test fun `offers the couples type for a linked member with its default minutes`() = runBlocking {
        program(MemberPageFixtures.json(partner = "m2" to "Lior"))
        fake.on("POST", StandingFixtures.SERIES, StandingFixtures.written())
        val v = vm()
        v.load()
        assertEquals(listOf("t1", "t2"), v.state.value.types.map { it.id })
        v.setType("t2")
        v.fill(0, 1, "08:00")
        assertTrue(v.save())
        val body = posted()
        assertEquals("t2", body["appointment_type_id"]!!.jsonPrimitive.content)
        assertEquals(90, body["slots"]!!.jsonArray[0].jsonObject["duration_minutes"]!!.jsonPrimitive.int)
    }

    @Test fun `a disabled type is not offered`() = runBlocking {
        program()
        fake.on("GET", StandingFixtures.TYPES, MemberFixtures.page(listOf(StandingFixtures.typeJson("t1", enabled = false), StandingFixtures.typeJson("t3"))))
        val v = vm()
        v.load()
        assertEquals(listOf("t3"), v.state.value.types.map { it.id })
    }

    @Test fun `a manager cannot save without a reason`() = runBlocking {
        program()
        fake.on("POST", StandingFixtures.SERIES, StandingFixtures.written())
        val v = vm(ActingRole.manager)
        v.load()
        v.fill(0, 0, "19:00")
        assertFalse(v.save())
        assertTrue(v.state.value.reasonError)
        assertTrue(v.state.value.focusTick > 0)
        assertTrue(fake.requestsTo("POST", StandingFixtures.SERIES).isEmpty())
        v.setReason("  Pilot  ")
        assertFalse(v.state.value.reasonError)
        assertTrue(v.save())
        assertEquals("Pilot", posted()["reason"]!!.jsonPrimitive.content)
    }

    @Test fun `every role with availability manage_any needs a reason, a trainer without it does not`() = runBlocking {
        program()
        for (role in listOf(ActingRole.vice_manager, ActingRole.fitness_manager, ActingRole.area_manager, ActingRole.chain_admin)) {
            val v = vm(role)
            v.load()
            assertTrue("$role hint", v.state.value.managerReason)
            v.fill(0, 0, "19:00")
            assertFalse("$role saves without a reason", v.save())
            assertTrue("$role reasonError", v.state.value.reasonError)
        }
        assertFalse(vm(ActingRole.trainer).state.value.managerReason)
        assertTrue(vm(ActingRole.trainer, me = MemberFixtures.meAllowing(ActingRole.trainer, "availability.manage_any")).state.value.managerReason)
    }

    @Test fun `an incomplete row shows the line and sends nothing`() = runBlocking {
        program()
        val v = vm()
        v.load()
        v.setWeekday(0, 2)
        assertFalse(v.save())
        assertTrue(v.state.value.rowsError)
        assertTrue(fake.requestsTo("POST", StandingFixtures.SERIES).isEmpty())
        v.setTime(0, "07:00")
        assertFalse(v.state.value.rowsError)
    }

    @Test fun `rows are kept between 1 and 14`() = runBlocking {
        program()
        val v = vm()
        v.load()
        v.removeRow(0)
        assertEquals(1, v.state.value.rows.size)
        repeat(20) { v.addRow() }
        assertEquals(14, v.state.value.rows.size)
        v.removeRow(3)
        assertEquals(13, v.state.value.rows.size)
    }

    @Test fun `edit keeps booked sessions by default and sends cancel when chosen`() = runBlocking {
        program(MemberPageFixtures.json(), StandingFixtures.seriesJson())
        val put = "${StandingFixtures.SERIES}/sr1"
        fake.on("PUT", put, StandingFixtures.written(), StandingFixtures.written())
        val v = vm(seriesId = "sr1")
        v.load()
        assertEquals("keep", v.state.value.booked)
        assertTrue(v.save())
        assertEquals("3", posted("PUT", put)["expected_version"]!!.jsonPrimitive.content)
        assertEquals("keep", posted("PUT", put)["booked_future"]!!.jsonPrimitive.content)
        assertFalse(posted("PUT", put).containsKey("member_id"))
        v.setBooked("cancel")
        v.setReason("moved away")
        assertTrue(v.save())
        assertEquals("cancel", posted("PUT", put, 1)["booked_future"]!!.jsonPrimitive.content)
        assertEquals(0, fake.requestsTo("POST", StandingFixtures.SERIES).size)
    }

    @Test fun `a requester cancelling booked sessions needs a reason (D311)`() = runBlocking {
        program(MemberPageFixtures.json(), StandingFixtures.seriesJson())
        val put = "${StandingFixtures.SERIES}/sr1"
        fake.on("PUT", put, StandingFixtures.written())
        val v = vm(seriesId = "sr1")
        v.load()
        v.setBooked("cancel")
        assertFalse(v.save())
        assertTrue(v.state.value.reasonError)
        assertTrue(v.state.value.focusTick > 0)
        assertTrue(fake.requestsTo("PUT", put).isEmpty())
        v.setReason("  moved away  ")
        assertTrue(v.save())
        assertEquals("moved away", posted("PUT", put)["reason"]!!.jsonPrimitive.content)
    }

    @Test fun `a role that may cancel without charge sends cancel with no reason`() = runBlocking {
        program(MemberPageFixtures.json(), StandingFixtures.seriesJson())
        val put = "${StandingFixtures.SERIES}/sr1"
        fake.on("PUT", put, StandingFixtures.written())
        val v = vm(seriesId = "sr1", me = MemberFixtures.meAllowing(ActingRole.trainer, "credits.cancel_no_charge"))
        v.load()
        v.setBooked("cancel")
        assertTrue(v.save())
        assertFalse(posted("PUT", put).containsKey("reason"))
    }

    @Test fun `edit waits for the stored series`() = runBlocking {
        program(MemberPageFixtures.json(), StandingFixtures.seriesJson(slots = listOf(StandingFixtures.slot(weekday = 2, time = "20:00", minutes = 45))))
        val v = vm(seriesId = "sr1")
        assertTrue(v.state.value.waiting)
        v.setTime(0, "07:00")
        assertNull(v.state.value.rows[0].time)
        v.load()
        assertFalse(v.state.value.waiting)
        assertEquals(listOf(SlotRow(2, "20:00", 45)), v.state.value.rows)
        assertEquals("t1", v.state.value.chosenType?.id)
    }

    @Test fun `a version conflict reloads the series, keeps the rows and sends the new version next`() = runBlocking {
        program(MemberPageFixtures.json(), StandingFixtures.seriesJson(version = 3))
        fake.on("GET", StandingFixtures.SERIES, StandingFixtures.list(StandingFixtures.seriesJson(version = 3)), StandingFixtures.list(StandingFixtures.seriesJson(version = 4)))
        val put = "${StandingFixtures.SERIES}/sr1"
        fake.on("PUT", put, FakeAnswer.problem(409, "VERSION_CONFLICT"), StandingFixtures.written())
        val v = vm(seriesId = "sr1")
        v.load()
        v.setTime(0, "21:00")
        assertFalse(v.save())
        assertEquals("VERSION_CONFLICT", v.state.value.error)
        assertEquals("21:00", v.state.value.rows[0].time)
        assertTrue(v.save())
        assertEquals("3", posted("PUT", put, 0)["expected_version"]!!.jsonPrimitive.content)
        assertEquals("4", posted("PUT", put, 1)["expected_version"]!!.jsonPrimitive.content)
        val keys = fake.requestsTo("PUT", put).map { it.headers["idempotency-key"] }
        assertNotEquals(keys[0], keys[1])
    }

    @Test fun `a conflict whose series is no longer listed keeps the save blocked`() = runBlocking {
        program(MemberPageFixtures.json(), StandingFixtures.seriesJson(version = 3))
        fake.on("GET", StandingFixtures.SERIES, StandingFixtures.list(StandingFixtures.seriesJson(version = 3)), StandingFixtures.list())
        val put = "${StandingFixtures.SERIES}/sr1"
        fake.on("PUT", put, FakeAnswer.problem(409, "VERSION_CONFLICT"), StandingFixtures.written())
        val v = vm(seriesId = "sr1")
        v.load()
        v.setTime(0, "21:00")
        assertFalse(v.save())
        // The re-read no longer has the series: the stale version is not sent again.
        assertFalse(v.save())
        assertEquals(1, fake.requestsTo("PUT", put).size)
    }

    @Test fun `a conflict on a series stopped elsewhere shows it as gone, not a generic read error`() = runBlocking {
        program(MemberPageFixtures.json(), StandingFixtures.seriesJson(version = 3))
        fake.on(
            "GET", StandingFixtures.SERIES,
            StandingFixtures.list(StandingFixtures.seriesJson(version = 3)),
            StandingFixtures.list(StandingFixtures.seriesJson(version = 4, state = "stopped")),
        )
        val put = "${StandingFixtures.SERIES}/sr1"
        fake.on("PUT", put, FakeAnswer.problem(409, "VERSION_CONFLICT"), StandingFixtures.written())
        val v = vm(seriesId = "sr1")
        v.load()
        v.setTime(0, "21:00")
        assertFalse(v.save())
        // The screen reads "no longer available" from a missing series; nothing more is sent.
        assertNull(v.state.value.existing)
        assertFalse(v.save())
        assertEquals(1, fake.requestsTo("PUT", put).size)
    }

    @Test fun `a stopped series opens in the gone state`() = runBlocking {
        program(MemberPageFixtures.json(), StandingFixtures.seriesJson(state = "stopped"))
        val v = vm(seriesId = "sr1")
        v.load()
        assertNull(v.state.value.existing)
        assertFalse(v.state.value.waiting)
    }

    @Test fun `a conflict whose series is no longer listed shows it as gone`() = runBlocking {
        program(MemberPageFixtures.json(), StandingFixtures.seriesJson(version = 3))
        fake.on("GET", StandingFixtures.SERIES, StandingFixtures.list(StandingFixtures.seriesJson(version = 3)), StandingFixtures.list())
        fake.on("PUT", "${StandingFixtures.SERIES}/sr1", FakeAnswer.problem(409, "VERSION_CONFLICT"), StandingFixtures.written())
        val v = vm(seriesId = "sr1")
        v.load()
        assertFalse(v.save())
        assertNull(v.state.value.existing)
    }

    @Test fun `a retry after a dropped connection reuses the key, an edit makes a new one`() = runBlocking {
        program()
        fake.on("POST", StandingFixtures.SERIES, FakeAnswer.NetworkFailure, FakeAnswer.NetworkFailure, StandingFixtures.written())
        val v = vm()
        v.load()
        v.fill(0, 0, "19:00")
        v.save()
        v.save()
        v.setTime(0, "19:30")
        assertTrue(v.save())
        val keys = fake.requestsTo("POST", StandingFixtures.SERIES).map { it.headers["idempotency-key"] }
        assertEquals(keys[0], keys[1])
        assertNotEquals(keys[1], keys[2])
    }

    @Test fun `a refusal shows its message and keeps the rows`() = runBlocking {
        program()
        fake.on("POST", StandingFixtures.SERIES, FakeAnswer.problem(409, "STANDING_SERIES_EXISTS"))
        val v = vm()
        v.load()
        v.fill(0, 0, "19:00")
        assertFalse(v.save())
        assertEquals("STANDING_SERIES_EXISTS", v.state.value.error)
        assertEquals("19:00", v.state.value.rows[0].time)
        assertNull(v.state.value.result)
    }

    @Test fun `no access loads nothing and offers nothing`() = runBlocking {
        program()
        val v = vm(ActingRole.consultant)
        v.load()
        assertEquals(false, v.state.value.allowed)
        assertTrue(fake.requests.none { it.path.endsWith("/standing-series") || it.path.endsWith("/providers") })
        v.fill(0, 0, "19:00")
        assertFalse(v.save())
    }

    @Test fun `saving a series refreshes the calendar and the page`() = runBlocking {
        program()
        val written = StandingFixtures.written(
            occurrences = listOf(StandingFixtures.occurrence("2026-11-08", outcome = "booked", appointment = "a1")),
        )
        fake.on("POST", StandingFixtures.SERIES, written, StandingFixtures.written())
        val heard = mutableListOf<String>()
        val job = launch(start = CoroutineStart.UNDISPATCHED) { AppointmentChanges.events.collect { heard += it } }
        try {
            val appts = AppointmentChanges.version.value
            val members = MemberChanges.version.value
            val v = vm()
            v.load()
            v.fill(0, 0, "19:00")
            assertTrue(v.save())
            assertTrue(AppointmentChanges.version.value > appts)
            assertTrue(MemberChanges.version.value > members)
            awaitUntil { "a1" in heard }
            // Nothing booked or cancelled: the series id goes out, so the calendar still looks again.
            v.setTime(0, "20:00")
            assertTrue(v.save())
            awaitUntil { "sr1" in heard }
        } finally {
            job.cancel()
        }
    }

    @Test fun `the summary says one session booked for a single booking`() = runBlocking {
        val one = result(
            """{"series":${StandingFixtures.seriesJson()},"occurrences":[${StandingFixtures.occurrence("2026-11-08", outcome = "booked", appointment = "a1")}]}""",
        )
        assertEquals(listOf(hebrew(K.STANDING_SUMMARY_BOOKED_ONE)), Standing.summaryLines(one, null, he))
        val many = result(
            """{"series":${StandingFixtures.seriesJson()},"occurrences":[""" +
                StandingFixtures.occurrence("2026-11-08", outcome = "booked", appointment = "a1") + "," +
                StandingFixtures.occurrence("2026-11-15", outcome = "booked", appointment = "a2") + "," +
                StandingFixtures.occurrence("2026-11-22", outcome = "skipped", reason = "MEMBER_OVERLAP") + """],"cancelled":["a9"]}""",
        )
        val lines = Standing.summaryLines(many, "feminine", he)
        assertEquals(hebrew(K.STANDING_SUMMARY_BOOKED, "n" to 2), lines[0])
        assertEquals(hebrew(K.STANDING_SUMMARY_CANCELLED_ONE), lines[1])
        assertTrue(lines[2].contains("למתאמנת"))
        assertEquals(3, lines.size)
    }

    @Test fun `new series for linked member at zero couples disables couples and starts on the session`() = runBlocking {
        program(MemberPageFixtures.json(partner = "m2" to "Lior", couples = 0))
        val v = vm()
        v.load()
        assertEquals(mapOf("t2" to dev.omni.pilot.appointments.TypeBlock.NO_COUPLES_WORKOUTS), v.state.value.blocked)
        assertEquals("t1", v.state.value.chosenType?.id)
    }

    @Test fun `new series for linked member whose partner is at zero disables couples`() = runBlocking {
        program(MemberPageFixtures.json(partner = "m2" to "Lior", couples = 4, partnerCouples = 0))
        val v = vm()
        v.load()
        assertEquals(mapOf("t2" to dev.omni.pilot.appointments.TypeBlock.PARTNER_NO_COUPLES_WORKOUTS), v.state.value.blocked)
        assertEquals("t1", v.state.value.chosenType?.id)
    }

    @Test fun `setType ignores blocked couples`() = runBlocking {
        program(MemberPageFixtures.json(partner = "m2" to "Lior", couples = 0))
        val v = vm()
        v.load()
        v.setType("t2")
        assertEquals("t1", v.state.value.chosenType?.id)
    }

    @Test fun `a changed series keeps its fixed type`() = runBlocking {
        program(MemberPageFixtures.json(partner = "m2" to "Lior", couples = 0), StandingFixtures.seriesJson(typeId = "t2"))
        val v = vm(seriesId = "sr1")
        v.load()
        assertTrue(v.state.value.blocked.isEmpty())
        assertEquals("t2", v.state.value.chosenType?.id)
    }
}
