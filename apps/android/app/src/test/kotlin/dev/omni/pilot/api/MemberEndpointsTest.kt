package dev.omni.pilot.api

import dev.omni.pilot.api.model.ChangeSeriesBody
import dev.omni.pilot.api.model.CoupleRequestAnswered
import dev.omni.pilot.api.model.CreateCoupleRequestBody
import dev.omni.pilot.api.model.CreatePackageBody
import dev.omni.pilot.api.model.ExtendExpiryBody
import dev.omni.pilot.api.model.PackageKind
import dev.omni.pilot.api.model.PackageKindInput
import dev.omni.pilot.api.model.StandingOccurrenceOutcome
import dev.omni.pilot.api.model.StandingSeriesState
import dev.omni.pilot.api.model.StandingSlotBody
import dev.omni.pilot.api.model.StopSeriesBody
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MemberEndpointsTest {
    private val fake = FakeApi()
    private val branch = "b1"
    private val key = Mutation("k".repeat(32))
    private val members = "/branches/$branch/members/m1"

    private fun packageJson(id: String, kind: String = "personal", expires: String? = "2026-12-31") =
        """{"id":"$id","member_id":"m1","count":10,"used":2,"remaining":8,"expires_on":${expires?.let { "\"$it\"" }},"expired_now":false,
        |"price_per_workout_minor":15000,"kind":"$kind","couple_purchase_id":null,"purchased_at":"2026-10-01T08:00:00.000Z","version":4}""".trimMargin().replace("\n", "")

    private fun memberJson(id: String = "m1") =
        """{"id":"$id","branch_id":"$branch","display_name":"Dana","form_of_address":"feminine","phone_e164":"+972501234567","active":true,
        |"membership_expires_on":null,"membership_current":true,"bookable":true,"admission_state":"registered","assigned_trainer":null,
        |"credit":null,"couples_credit":null,"counselling_credit":null,"assigned_consultant":null,"couple_id":null,"partner":null,
        |"open_couple_request":null,"version":7}""".trimMargin().replace("\n", "")

    private fun page(rows: List<String>, next: String?) = Answer.Reply(
        200,
        """{"data":[${rows.joinToString(",")}],"page":{"next_cursor":${next?.let { "\"$it\"" } ?: "null"},"has_more":${next != null},"as_of":"2026-11-01T00:00:00.000Z"},"request_id":"r"}""",
    )

    private fun seriesJson(id: String, state: String = "active", occurrences: String = "[]") =
        """{"id":"$id","version":2,"member_id":"m1","member_name":"Dana","partner_member_id":null,"partner_name":null,
        |"appointment_type_id":"t1","books_from":"2026-11-01","state":"$state","stop_reason":null,
        |"slots":[{"id":"sl1","weekday":0,"local_time":"18:00","duration_minutes":60}],"occurrences":$occurrences}""".trimMargin().replace("\n", "")

    @Test fun `packages follows the cursor`() = runBlocking {
        fake.on("GET", "$members/packages", page(listOf(packageJson("p1")), "c2"), page(listOf(packageJson("p2", "counselling")), null))
        val rows = fake.api.packages(branch, ActingRole.manager, "m1")
        assertEquals(listOf("p1", "p2"), rows.map { it.id })
        assertEquals(PackageKind.COUNSELLING, rows[1].kind)
        val calls = fake.requestsTo("GET", "$members/packages")
        assertEquals(2, calls.size)
        assertTrue(calls[0].query.contains("limit=100"))
        assertTrue(calls[1].query.contains("cursor=c2"))
        assertEquals("manager", calls[0].headers["x-acting-role"])
    }

    @Test fun `remove expiry sends an explicit null`() = runBlocking {
        fake.on("POST", "$members/packages/p1/extend-expiry", Answer.Reply(200, """{"data":${packageJson("p1", expires = null)},"operation_id":"o","request_id":"r"}"""))
        val out = fake.api.extendPackageExpiry(
            branch,
            ActingRole.manager,
            "m1",
            "p1",
            ExtendExpiryBody(expires_on = null, expected_version = 4, reason = "gift"),
            key,
        )
        assertNull(out.expires_on)
        val req = fake.requestsTo("POST", "$members/packages/p1/extend-expiry").single()
        val body: JsonObject = Json.parseToJsonElement(req.body).jsonObject
        assertEquals(setOf("expires_on", "expected_version", "reason"), body.keys)
        assertEquals(JsonNull, body["expires_on"])
        assertEquals("4", body["expected_version"]!!.jsonPrimitive.content)
        assertEquals("gift", body["reason"]!!.jsonPrimitive.content)
        assertEquals("k".repeat(32), req.headers["idempotency-key"])
    }

    @Test fun `extend sends the new date as text`() = runBlocking {
        fake.on("POST", "$members/packages/p1/extend-expiry", Answer.Reply(200, """{"data":${packageJson("p1")},"request_id":"r"}"""))
        fake.api.extendPackageExpiry(branch, ActingRole.manager, "m1", "p1", ExtendExpiryBody(expires_on = "2027-01-31", expected_version = 4, reason = "gift"), key)
        val body = Json.parseToJsonElement(fake.requestsTo("POST", "$members/packages/p1/extend-expiry").single().body).jsonObject
        assertEquals("2027-01-31", body["expires_on"]!!.jsonPrimitive.content)
    }

    @Test fun `extendPackageExpiry body keys match the serializer`() = runBlocking {
        // The body is written by hand to keep an explicit null; a field added to ExtendExpiryBody must reach the wire too.
        fake.on("POST", "$members/packages/p1/extend-expiry", Answer.Reply(200, """{"data":${packageJson("p1")},"request_id":"r"}"""))
        fake.api.extendPackageExpiry(branch, ActingRole.manager, "m1", "p1", ExtendExpiryBody(expires_on = null, expected_version = 4, reason = "gift"), key)
        val body = Json.parseToJsonElement(fake.requestsTo("POST", "$members/packages/p1/extend-expiry").single().body).jsonObject
        val descriptor = ExtendExpiryBody.serializer().descriptor
        assertEquals((0 until descriptor.elementsCount).map { descriptor.getElementName(it) }.toSet(), body.keys)
    }

    @Test fun `a couples package result decodes both packages`() = runBlocking {
        fake.on(
            "POST",
            "$members/packages",
            Answer.Reply(201, """{"data":{"packages":[${packageJson("p1", "couples")},${packageJson("p2", "couples")}],"member":${memberJson()}},"operation_id":"o","request_id":"r"}"""),
        )
        val out = fake.api.createPackage(branch, ActingRole.manager, "m1", CreatePackageBody(kind = PackageKindInput.couples, count = 10, expected_member_version = 7), key)
        assertNull(out.`package`)
        assertEquals(listOf("p1", "p2"), out.packages!!.map { it.id })
        assertEquals("m1", out.member.id)
        val body = Json.parseToJsonElement(fake.requestsTo("POST", "$members/packages").single().body).jsonObject
        assertEquals("couples", body["kind"]!!.jsonPrimitive.content)
        assertEquals(setOf("kind", "count", "expected_member_version"), body.keys)
    }

    @Test fun `a personal package result decodes one`() = runBlocking {
        fake.on("POST", "$members/packages", Answer.Reply(201, """{"data":{"package":${packageJson("p1")},"member":${memberJson()}},"request_id":"r"}"""))
        val out = fake.api.createPackage(branch, ActingRole.manager, "m1", CreatePackageBody(count = 10, expected_member_version = 7), key)
        assertEquals("p1", out.`package`!!.id)
        assertNull(out.packages)
    }

    @Test fun `reassign trainer and consultant post to their routes`() = runBlocking {
        val assignment =
            """{"id":"a1","member_id":"m1","trainer_staff_id":"s1","trainer_display_name":"Noa","valid_from":"2026-11-01T00:00:00.000Z","valid_until":null,"reason":null}"""
        fake.on("POST", "$members/trainer-assignments", Answer.Reply(200, """{"data":{"assignment":$assignment,"member":${memberJson()}},"request_id":"r"}"""))
        fake.on("POST", "$members/consultant-assignments", Answer.Reply(200, """{"data":${memberJson()},"request_id":"r"}"""))
        val trainer = fake.api.reassignTrainer(branch, ActingRole.consultant, "m1", dev.omni.pilot.api.model.ReassignBody("s1", 7, "why"), key)
        assertEquals("Noa", trainer.assignment.trainer_display_name)
        val consultant = fake.api.reassignConsultant(branch, ActingRole.receptionist, "m1", dev.omni.pilot.api.model.ReassignConsultantBody("s2", 7, "why"), key)
        assertEquals("m1", consultant.id)
        assertEquals("receptionist", fake.requestsTo("POST", "$members/consultant-assignments").single().headers["x-acting-role"])
    }

    @Test fun `create request sends both ids as an array`() = runBlocking {
        fake.on("POST", "/branches/$branch/couple-requests", Answer.Reply(201, """{"data":${requestJson("q1")},"request_id":"r"}"""))
        val out = fake.api.createCoupleRequest(branch, ActingRole.consultant, CreateCoupleRequestBody(member_ids = listOf("m1", "m2")), key)
        assertEquals("q1", out.id)
        val body = Json.parseToJsonElement(fake.requestsTo("POST", "/branches/$branch/couple-requests").single().body).jsonObject
        assertEquals(listOf("m1", "m2"), body["member_ids"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertTrue(body["member_ids"] is JsonArray)
    }

    private fun requestJson(id: String) =
        """{"id":"$id","state":"open","member_a":{"member_id":"m1","display_name":"Dana","answer":null,"via":null},
        |"member_b":{"member_id":"m2","display_name":"Rami","answer":null,"via":null},"requested_by_staff_id":"s1",
        |"requested_at":"2026-11-01T08:00:00.000Z","expires_at":"2026-11-08T08:00:00.000Z","couple_id":null,"version":1}""".trimMargin().replace("\n", "")

    @Test fun `withdraw and desk answer use their routes and bodies`() = runBlocking {
        fake.on("POST", "/branches/$branch/couple-requests/q1/withdraw", Answer.Reply(200, """{"data":${requestJson("q1")},"request_id":"r"}"""))
        fake.on("POST", "/branches/$branch/couple-requests/q1/desk-answer", Answer.Reply(200, """{"data":${requestJson("q1")},"request_id":"r"}"""))
        fake.api.withdrawCoupleRequest(branch, ActingRole.manager, "q1", dev.omni.pilot.api.model.WithdrawCoupleRequestBody(1), key)
        fake.api.deskAnswerCoupleRequest(branch, ActingRole.receptionist, "q1", dev.omni.pilot.api.model.DeskAnswerCoupleRequestBody("m1", dev.omni.pilot.api.model.CoupleRequestAnswer.confirm), key)
        val w = Json.parseToJsonElement(fake.requestsTo("POST", "/branches/$branch/couple-requests/q1/withdraw").single().body).jsonObject
        assertEquals(setOf("expected_version"), w.keys)
        val d = Json.parseToJsonElement(fake.requestsTo("POST", "/branches/$branch/couple-requests/q1/desk-answer").single().body).jsonObject
        assertEquals("confirm", d["answer"]!!.jsonPrimitive.content)
    }

    @Test fun `couple and unlink`() = runBlocking {
        val couple =
            """{"id":"c1","member_a":{"member_id":"m1","display_name":"Dana"},"member_b":{"member_id":"m2","display_name":"Rami"},"linked_at":"2026-10-01T08:00:00.000Z","unlinked_at":null,"version":3}"""
        fake.on("GET", "/branches/$branch/couples/c1", Answer.Reply(200, """{"data":$couple,"request_id":"r"}"""))
        fake.on("POST", "/branches/$branch/couples/c1/unlink", Answer.Reply(200, """{"data":{"couple":$couple,"members":[${memberJson("m1")},${memberJson("m2")}]},"request_id":"r"}"""))
        assertEquals(3, fake.api.couple(branch, ActingRole.manager, "c1").version)
        val out = fake.api.unlinkCouple(branch, ActingRole.manager, "c1", dev.omni.pilot.api.model.UnlinkCoupleBody("done", 3), key)
        assertEquals(listOf("m1", "m2"), out.members.map { it.id })
    }

    @Test fun `my couple requests acts as member`() = runBlocking {
        fake.on(
            "GET",
            "/branches/$branch/me/couple-requests",
            Answer.Reply(200, """{"data":[{"id":"q1","partner_name":"Rami","expires_at":"2026-11-08T08:00:00.000Z"}],"request_id":"r"}"""),
        )
        val rows = fake.api.myCoupleRequests(branch)
        assertEquals("Rami", rows.single().partner_name)
        assertEquals("member", fake.requestsTo("GET", "/branches/$branch/me/couple-requests").single().headers["x-acting-role"])
    }

    @Test fun `confirm sends no body and the key`() = runBlocking {
        fake.on("POST", "/branches/$branch/me/couple-requests/q1/confirm", Answer.Reply(200, """{"data":{"id":"q1","state":"linked","couple_id":"c1"},"operation_id":"o","request_id":"r"}"""))
        fake.on("POST", "/branches/$branch/me/couple-requests/q1/decline", Answer.Reply(200, """{"data":{"id":"q1","state":"declined","couple_id":null},"request_id":"r"}"""))
        val confirmed: CoupleRequestAnswered = fake.api.confirmCoupleRequest(branch, "q1", key)
        assertEquals("c1", confirmed.couple_id)
        val req = fake.requestsTo("POST", "/branches/$branch/me/couple-requests/q1/confirm").single()
        assertEquals("", req.body)
        assertEquals("k".repeat(32), req.headers["idempotency-key"])
        assertEquals("member", req.headers["x-acting-role"])
        assertEquals("declined", fake.api.declineCoupleRequest(branch, "q1", Mutation("j".repeat(32))).state)
    }

    @Test fun `standing series unwraps the list`() = runBlocking {
        val occurrences = """[{"local_date":"2026-11-01","local_time":"18:00","outcome":"booked","appointment_id":"a1","appointment_status":"confirmed"}]"""
        fake.on("GET", "/branches/$branch/providers/s1/standing-series", Answer.Reply(200, """{"data":{"series":[${seriesJson("r1", occurrences = occurrences)}]},"request_id":"r"}"""))
        val rows = fake.api.standingSeries(branch, ActingRole.trainer, "s1")
        assertEquals("r1", rows.single().id)
        assertEquals(StandingSeriesState.ACTIVE, rows.single().state)
        assertEquals(StandingOccurrenceOutcome.BOOKED, rows.single().occurrences!!.single().outcome)
        assertEquals("trainer", fake.requestsTo("GET", "/branches/$branch/providers/s1/standing-series").single().headers["x-acting-role"])
    }

    @Test fun `create change and stop series use their routes`() = runBlocking {
        val path = "/branches/$branch/providers/s1/standing-series"
        val write = """{"data":{"series":${seriesJson("r1")},"occurrences":[],"cancelled":["a9"]},"request_id":"r"}"""
        fake.on("POST", path, Answer.Reply(201, write))
        fake.on("PUT", "$path/r1", Answer.Reply(200, write))
        fake.on("POST", "$path/r1/stop", Answer.Reply(200, write))
        val slot = StandingSlotBody(weekday = 0, local_time = "18:00")
        fake.api.createSeries(branch, ActingRole.trainer, "s1", dev.omni.pilot.api.model.CreateSeriesBody("m1", "t1", slots = listOf(slot)), key)
        val changed = fake.api.changeSeries(branch, ActingRole.trainer, "s1", "r1", ChangeSeriesBody(expected_version = 2, slots = listOf(slot)), key)
        assertEquals(listOf("a9"), changed.cancelled)
        fake.api.stopSeries(branch, ActingRole.trainer, "s1", "r1", StopSeriesBody(expected_version = 2, booked_future = dev.omni.pilot.api.model.SeriesBookedFuture.cancel), key)
        val body = Json.parseToJsonElement(fake.requestsTo("POST", "$path/r1/stop").single().body).jsonObject
        assertEquals("cancel", body["booked_future"]!!.jsonPrimitive.content)
    }

    @Test fun `change series is a PUT`() = runBlocking {
        val path = "/branches/$branch/providers/s1/standing-series/r1"
        fake.on("PUT", path, Answer.Reply(200, """{"data":{"series":${seriesJson("r1")}},"request_id":"r"}"""))
        fake.api.changeSeries(branch, ActingRole.manager, "s1", "r1", ChangeSeriesBody(expected_version = 2, slots = emptyList()), key)
        val req = fake.requestsTo("PUT", path).single()
        assertEquals("k".repeat(32), req.headers["idempotency-key"])
        assertEquals("manager", req.headers["x-acting-role"])
        assertNotNull(Json.parseToJsonElement(req.body).jsonObject["slots"])
    }

    @Test fun `unknown series state and outcome decode`() = runBlocking {
        val occurrences = """[{"local_date":"2026-11-01","local_time":"18:00","outcome":"deferred"}]"""
        fake.on("GET", "/branches/$branch/providers/s1/standing-series", Answer.Reply(200, """{"data":{"series":[${seriesJson("r1", state = "paused", occurrences = occurrences)}]},"request_id":"r"}"""))
        val row = fake.api.standingSeries(branch, ActingRole.trainer, "s1").single()
        assertEquals("paused", row.state.value)
        assertTrue(row.state != StandingSeriesState.ACTIVE)
        assertEquals("deferred", row.occurrences!!.single().outcome.value)
    }
}
