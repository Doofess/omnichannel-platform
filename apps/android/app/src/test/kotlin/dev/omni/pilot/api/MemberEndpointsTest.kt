package dev.omni.pilot.api

import dev.omni.pilot.api.model.ChangeSeriesBody
import dev.omni.pilot.api.model.CreatePackageBody
import dev.omni.pilot.api.model.ActivityBody
import dev.omni.pilot.api.model.ExtendExpiryBody
import dev.omni.pilot.api.model.MembershipExpiryBody
import dev.omni.pilot.api.model.RegisterMemberBody
import dev.omni.pilot.api.model.UpdateClientNumberBody
import dev.omni.pilot.api.model.UpdateMemberNamesBody
import dev.omni.pilot.api.model.UpdateStaffNamesBody
import dev.omni.pilot.api.model.LinkCoupleBody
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
import org.junit.Assert.assertFalse
import org.junit.Assert.fail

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
        |"version":7}""".trimMargin().replace("\n", "")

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

    @Test fun `link couple posts both ids and both versions as arrays`() = runBlocking {
        val couple =
            """{"id":"c1","member_a":{"member_id":"m1","display_name":"Dana"},"member_b":{"member_id":"m2","display_name":"Rami"},"linked_at":"2026-10-01T08:00:00.000Z","unlinked_at":null,"version":1}"""
        fake.on("POST", "/branches/$branch/couples", Answer.Reply(201, """{"data":{"couple":$couple,"members":[${memberJson("m1")},${memberJson("m2")}]},"request_id":"r"}"""))
        val out = fake.api.linkCouple(branch, ActingRole.consultant, LinkCoupleBody(member_ids = listOf("m1", "m2"), expected_member_versions = listOf(3, 4)), key)
        assertEquals(listOf("m1", "m2"), out.members.map { it.id })
        val req = fake.requestsTo("POST", "/branches/$branch/couples").single()
        val body = Json.parseToJsonElement(req.body).jsonObject
        assertEquals(listOf("m1", "m2"), body["member_ids"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertEquals(listOf("3", "4"), body["expected_member_versions"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertTrue(body["member_ids"] is JsonArray)
        assertEquals("consultant", req.headers["x-acting-role"])
        assertEquals("k".repeat(32), req.headers["idempotency-key"])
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

    @Test fun `credit request calls use their seven routes`() = runBlocking {
        val base = "/branches/$branch/credit-requests"
        val row = """{"id":"r1","kind":"free_workout","state":"open","member":{"member_id":"m1","display_name":"Dana"},"partner":null,"workout_kind":"personal","appointment":null,"reason":"x","requested_by":{"staff_id":"s1","display_name":"Noa"},"requested_role":"trainer","decided_by":null,"decision_note":null,"created_at":"2026-11-01T08:00:00Z","decided_at":null,"sale_id":null,"version":1}"""
        fun env(data: String) = Answer.Reply(200, """{"data":$data,"request_id":"r"}""")
        fake.on("GET", base, env("""{"requests":[$row]}"""))
        fake.on("GET", "$base/r1", env(row))
        fake.on("POST", "$base/r1/approve", env(row))
        fake.on("POST", "$base/r1/reject", env(row))
        fake.on("POST", "$base/r1/withdraw", env(row))
        fake.on("POST", "/branches/$branch/members/m1/free-workout-requests", Answer.Reply(201, """{"data":$row,"request_id":"r"}"""))
        fake.on("POST", "/branches/$branch/members/m1/free-workouts", env("""{"member":${memberJson("m1")}}"""))

        assertEquals("r1", fake.api.creditRequests(branch, ActingRole.manager).single().id)
        assertEquals("state=open", fake.requestsTo("GET", base).single().query)
        fake.api.creditRequests(branch, ActingRole.manager, "approved")
        assertEquals("state=approved", fake.requestsTo("GET", base)[1].query)
        assertEquals("manager", fake.requestsTo("GET", base)[0].headers["x-acting-role"])
        assertEquals(1, fake.api.creditRequest(branch, ActingRole.manager, "r1").version)
        fake.api.approveCreditRequest(branch, ActingRole.manager, "r1", dev.omni.pilot.api.model.ApproveCreditRequestBody(note = "ok", expected_version = 1, expires_on = "2026-12-01"), key)
        fake.api.rejectCreditRequest(branch, ActingRole.manager, "r1", dev.omni.pilot.api.model.RejectCreditRequestBody(expected_version = 1), key)
        fake.api.withdrawCreditRequest(branch, ActingRole.trainer, "r1", dev.omni.pilot.api.model.WithdrawCreditRequestBody(expected_version = 1), key)
        fake.api.requestFreeWorkout(branch, ActingRole.trainer, "m1", dev.omni.pilot.api.model.FreeWorkoutRequestBody(dev.omni.pilot.api.model.FreeWorkoutKind.personal, "birthday"), key)
        val given = fake.api.giveFreeWorkout(branch, ActingRole.manager, "m1", dev.omni.pilot.api.model.FreeWorkoutBody(dev.omni.pilot.api.model.FreeWorkoutKind.couples, "gift", null, 4), key)
        assertEquals("m1", given.member.id)
        val approve = Json.parseToJsonElement(fake.requestsTo("POST", "$base/r1/approve").single().body).jsonObject
        assertEquals("2026-12-01", approve["expires_on"]!!.jsonPrimitive.content)
        assertEquals("1", approve["expected_version"]!!.jsonPrimitive.content)
        val give = Json.parseToJsonElement(fake.requestsTo("POST", "/branches/$branch/members/m1/free-workouts").single().body).jsonObject
        assertEquals("couples", give["kind"]!!.jsonPrimitive.content)
        assertEquals("4", give["expected_member_version"]!!.jsonPrimitive.content)
        assertEquals(1, fake.requestsTo("POST", "$base/r1/reject").size)
        assertEquals("trainer", fake.requestsTo("POST", "$base/r1/withdraw").single().headers["x-acting-role"])
        assertEquals(1, fake.requestsTo("POST", "/branches/$branch/members/m1/free-workout-requests").size)
    }

    @Test fun `price list, purchases and monthly totals use their routes`() = runBlocking {
        val base = "/branches/$branch"
        val price = """{"price_id":"p1","kind":"personal","size":12,"level":2,"price_minor":108000,"version":3}"""
        fun env(data: String) = Answer.Reply(200, """{"data":$data,"request_id":"r"}""")
        fake.on("POST", "$base/price-list", Answer.Reply(201, """{"data":$price,"request_id":"r"}"""))
        fake.on("PATCH", "$base/price-list/p1", env(price))
        fake.on("POST", "$base/price-list/p1/retire", env(price))
        fake.on("GET", "$base/members/m1/purchases", env("""{"sales":[],"totals":{"personal":{"packages":0,"workouts":0},"couples":{"packages":0,"workouts":0},"free_workouts":{"personal":0,"couples":0}}}"""))
        fake.on("GET", "$base/reports/monthly", env("""{"months":[]}"""))

        val made = fake.api.createPrice(branch, ActingRole.chain_admin, dev.omni.pilot.api.model.CreatePriceBody(dev.omni.pilot.api.model.PriceKindInput.personal, kotlinx.serialization.json.JsonPrimitive(12), 2, 108000, "new"), key)
        assertEquals("p1", made.price_id)
        fake.api.updatePrice(branch, ActingRole.chain_admin, "p1", dev.omni.pilot.api.model.UpdatePriceBody(109000, "raise", 3), key)
        fake.api.retirePrice(branch, ActingRole.chain_admin, "p1", dev.omni.pilot.api.model.RetirePriceBody("gone", 3), key)
        fake.api.purchases(branch, ActingRole.manager, "m1")
        assertEquals(0, fake.api.monthlyTotals(branch, ActingRole.manager, "2025-12", "2026-11").months.size)

        val create = fake.requestsTo("POST", "$base/price-list").single()
        assertEquals("k".repeat(32), create.headers["idempotency-key"])
        assertEquals("chain_admin", create.headers["x-acting-role"])
        val body = Json.parseToJsonElement(create.body).jsonObject
        assertEquals("12", body["size"]!!.jsonPrimitive.content)
        assertEquals("108000", body["price_minor"]!!.jsonPrimitive.content)
        assertEquals("new", body["reason"]!!.jsonPrimitive.content)
        val update = fake.requestsTo("PATCH", "$base/price-list/p1").single()
        assertEquals("k".repeat(32), update.headers["idempotency-key"])
        assertEquals("3", Json.parseToJsonElement(update.body).jsonObject["expected_version"]!!.jsonPrimitive.content)
        val retire = fake.requestsTo("POST", "$base/price-list/p1/retire").single()
        assertEquals("k".repeat(32), retire.headers["idempotency-key"])
        assertEquals("gone", Json.parseToJsonElement(retire.body).jsonObject["reason"]!!.jsonPrimitive.content)
        assertEquals("manager", fake.requestsTo("GET", "$base/members/m1/purchases").single().headers["x-acting-role"])
        assertEquals("from=2025-12&to=2026-11", fake.requestsTo("GET", "$base/reports/monthly").single().query)
    }

    // ---- plan 38: member administration ----

    private fun memberAnswer(status: Int = 200) = Answer.Reply(status, """{"data":${memberJson()},"operation_id":"o","request_id":"r"}""")

    @Test fun `registerMember posts the body without a form and parses the 201`() = runBlocking {
        fake.on("POST", "/branches/$branch/members", Answer.Reply(201, """{"data":${memberJson().dropLast(1)},"restored":false},"operation_id":"o","request_id":"r"}"""))
        val out = fake.api.registerMember(branch, ActingRole.receptionist, RegisterMemberBody(display_name = "Dana", phone_e164 = "+972501234567", client_number = "1234"), key)
        assertEquals("m1", out.id)
        val req = fake.requestsTo("POST", "/branches/$branch/members").single()
        assertEquals("receptionist", req.headers["x-acting-role"])
        assertEquals("k".repeat(32), req.headers["idempotency-key"])
        assertEquals(Json.parseToJsonElement("""{"display_name":"Dana","phone_e164":"+972501234567","client_number":"1234"}"""), Json.parseToJsonElement(req.body))
    }

    @Test fun `updateClientNumber patches with expected_member_version`() = runBlocking {
        fake.on("PATCH", "$members/client-number", memberAnswer())
        fake.api.updateClientNumber(branch, ActingRole.manager, "m1", UpdateClientNumberBody(client_number = "54321", reason = "typo", expected_member_version = 7), key)
        val req = fake.requestsTo("PATCH", "$members/client-number").single()
        assertEquals("manager", req.headers["x-acting-role"])
        assertEquals("k".repeat(32), req.headers["idempotency-key"])
        assertEquals(Json.parseToJsonElement("""{"client_number":"54321","reason":"typo","expected_member_version":7}"""), Json.parseToJsonElement(req.body))
    }

    @Test fun `updateMemberNames sends the four parts as explicit nulls and no full names`() = runBlocking {
        fake.on("PATCH", "$members/names", memberAnswer())
        // The full names of the body are never written: even when set, only the four parts reach the server.
        fake.api.updateMemberNames(
            branch, ActingRole.manager, "m1",
            UpdateMemberNamesBody(name_he = "אחר", expected_member_version = 7, first_name_he = "דנה", last_name_he = "לוי"), key,
        )
        val req = fake.requestsTo("PATCH", "$members/names").single()
        assertEquals("manager", req.headers["x-acting-role"])
        assertEquals("k".repeat(32), req.headers["idempotency-key"])
        assertEquals(Json.parseToJsonElement("""{"first_name_he":"דנה","last_name_he":"לוי","first_name_en":null,"last_name_en":null,"expected_member_version":7}"""), Json.parseToJsonElement(req.body))
    }

    @Test fun `updateStaffNames sends the four parts, a cleared one as null`() = runBlocking {
        val row = """{"staff_id":"s1","staff_number":1,"display_name":"Tali","phone_e164":null,"state":"active","roles":["trainer"],"version":3,"name_en":"Tali"}"""
        fake.on("PATCH", "/branches/$branch/staff/s1/names", Answer.Reply(200, """{"data":$row,"request_id":"r"}"""))
        val out = fake.api.updateStaffNames(branch, ActingRole.manager, "s1", UpdateStaffNamesBody(expected_version = 2, first_name_en = "Tali", last_name_en = "Levi"), key)
        assertEquals("Tali", out.name_en)
        assertNull(out.name_he)
        val req = fake.requestsTo("PATCH", "/branches/$branch/staff/s1/names").single()
        assertEquals(Json.parseToJsonElement("""{"first_name_he":null,"last_name_he":null,"first_name_en":"Tali","last_name_en":"Levi","expected_version":2}"""), Json.parseToJsonElement(req.body))
    }

    @Test fun `a register answer keeps its name parts when it becomes a member`() {
        val answered = OmniJson.json.decodeFromString(
            dev.omni.pilot.api.model.RegisteredMember.serializer(),
            dev.omni.pilot.appointments.member.MemberFixtures.member().dropLast(1) +
                ""","first_name_he":"דנה","last_name_he":"לוי","first_name_en":"Dana","last_name_en":"Levi","restored":false}""",
        )
        val m = answered.toMember()
        assertEquals("דנה", m.first_name_he)
        assertEquals("לוי", m.last_name_he)
        assertEquals("Dana", m.first_name_en)
        assertEquals("Levi", m.last_name_en)
    }

    @Test fun `setMemberActivity posts active, version and reason`() = runBlocking {
        fake.on("POST", "$members/activity", memberAnswer())
        fake.api.setMemberActivity(branch, ActingRole.manager, "m1", ActivityBody(active = false, expected_version = 7, reason = "left"), key)
        val req = fake.requestsTo("POST", "$members/activity").single()
        assertEquals("manager", req.headers["x-acting-role"])
        assertEquals("k".repeat(32), req.headers["idempotency-key"])
        assertEquals(Json.parseToJsonElement("""{"active":false,"expected_version":7,"reason":"left"}"""), Json.parseToJsonElement(req.body))
    }

    @Test fun `setMembershipExpiry with null sends an explicit null`() = runBlocking {
        fake.on("POST", "$members/membership-expiry", memberAnswer())
        fake.api.setMembershipExpiry(branch, ActingRole.manager, "m1", MembershipExpiryBody(expires_on = null, expected_version = 3, reason = "r"), key)
        val req = fake.requestsTo("POST", "$members/membership-expiry").single()
        assertEquals("manager", req.headers["x-acting-role"])
        assertEquals("k".repeat(32), req.headers["idempotency-key"])
        assertEquals(Json.parseToJsonElement("""{"expires_on":null,"expected_version":3,"reason":"r"}"""), Json.parseToJsonElement(req.body))
    }

    @Test fun `setMembershipExpiry with a date sends the string`() = runBlocking {
        fake.on("POST", "$members/membership-expiry", memberAnswer())
        fake.api.setMembershipExpiry(branch, ActingRole.manager, "m1", MembershipExpiryBody(expires_on = "2026-12-31", expected_version = 3, reason = "r"), key)
        val req = fake.requestsTo("POST", "$members/membership-expiry").single()
        assertEquals(Json.parseToJsonElement("""{"expires_on":"2026-12-31","expected_version":3,"reason":"r"}"""), Json.parseToJsonElement(req.body))
    }

    @Test fun `members sends phone_e164 and active only when given`() = runBlocking {
        fake.on("GET", "/branches/$branch/members", page(listOf(memberJson()), null))
        fake.api.members(branch, ActingRole.manager, null, null, null, phoneE164 = "+972521234567", active = false)
        fake.api.members(branch, ActingRole.manager, null, null, null)
        val calls = fake.requestsTo("GET", "/branches/$branch/members")
        assertTrue(calls[0].query.contains("phone_e164=%2B972521234567"))
        assertTrue(calls[0].query.contains("active=false"))
        assertTrue(!calls[1].query.contains("phone_e164") && !calls[1].query.contains("active"))
    }

    @Test fun `registerMember reads restored from the 200 of a returned card and false from a new one`() = runBlocking {
        val path = "/branches/$branch/members"
        val body = RegisterMemberBody(phone_e164 = "+972501234567", client_number = "1234")
        fake.on("POST", path, Answer.Reply(200, """{"data":${memberJson().dropLast(1)},"restored":true},"operation_id":"o","request_id":"r"}"""))
        assertTrue(fake.api.registerMember(branch, ActingRole.receptionist, body, key).restored)
        fake.on("POST", path, Answer.Reply(201, """{"data":${memberJson().dropLast(1)},"restored":false},"operation_id":"o","request_id":"r"}"""))
        assertFalse(fake.api.registerMember(branch, ActingRole.receptionist, body, key).restored)
    }

    @Test fun `a CLIENT_MOVE_CONFIRMATION_REQUIRED problem carries the client, and a malformed one is dropped`() = runBlocking {
        val path = "/branches/$branch/staff"
        val body = dev.omni.pilot.api.model.CreateStaffBody(phone_e164 = "+972501234567", roles = listOf(dev.omni.pilot.api.model.StaffRoleInput.trainer))
        fake.on("POST", path, Answer.problem(409, "CLIENT_MOVE_CONFIRMATION_REQUIRED", """"client":{"member_id":"m7","name":"Dana Levi","workouts_left":4}"""))
        try {
            fake.api.createStaff(branch, ActingRole.manager, body, key)
            fail("expected a problem")
        } catch (p: ApiProblem) {
            assertEquals(dev.omni.pilot.api.ClientToMove("m7", "Dana Levi", 4), p.client)
        }
        fake.on("POST", path, Answer.problem(409, "CLIENT_MOVE_CONFIRMATION_REQUIRED", """"client":{"nope":1}"""))
        try {
            fake.api.createStaff(branch, ActingRole.manager, body, key)
            fail("expected a problem")
        } catch (p: ApiProblem) {
            assertNull(p.client)
        }
    }
}
