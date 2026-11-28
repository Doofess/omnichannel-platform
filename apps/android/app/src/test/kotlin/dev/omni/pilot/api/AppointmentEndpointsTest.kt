package dev.omni.pilot.api

import dev.omni.pilot.api.model.AppointmentAllowedAction
import dev.omni.pilot.api.model.AppointmentProviderKind
import dev.omni.pilot.api.model.BookBody
import dev.omni.pilot.api.model.Key
import dev.omni.pilot.api.model.AppointmentStatus
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class AppointmentEndpointsTest {
    private val fake = FakeApi()
    private val branch = "b1"

    private fun appointmentJson(
        id: String,
        actions: String = """["move","cancel"]""",
        colour: String = """{"key":"blue","source":"default"}""",
        status: String = "confirmed",
        providerKind: String = "trainer",
        extra: String = "",
    ) = """{"id":"$id","branch_id":"$branch","member":{"id":"m1","display_name":"Dana"},"couple_id":null,"partner_member_id":null,
        |"partner_display_name":null,"provider":{"staff_id":"s1","display_name":"Noa","kind":"$providerKind"},
        |"type":{"id":"t1","name_he":"אימון","name_en":"Session","color":"blue"},"colour":$colour,
        |"starts_at":"2026-11-02T07:00:00.000Z","ends_at":"2026-11-02T08:00:00.000Z","duration_minutes":60,"status":"$status",
        |"version":3,"history":false,"unfunded_legacy":false,"allowed_actions":$actions$extra}""".trimMargin().replace("\n", "")

    private fun page(rows: List<String>, next: String?) = Answer.Reply(
        200,
        """{"data":[${rows.joinToString(",")}],"page":{"next_cursor":${next?.let { "\"$it\"" } ?: "null"},"has_more":${next != null},"as_of":"2026-11-01T00:00:00.000Z"},"request_id":"r"}""",
    )

    @Test fun `calendar follows the cursor to the end`() = runBlocking {
        fake.on("GET", "/branches/$branch/calendar", page(listOf(appointmentJson("a1")), "c2"), page(listOf(appointmentJson("a2")), null))
        val rows = fake.api.calendar(branch, ActingRole.trainer, "2026-11-01T00:00:00Z", "2026-11-08T00:00:00Z", null)
        assertEquals(listOf("a1", "a2"), rows.map { it.id })
        val calls = fake.requestsTo("GET", "/branches/$branch/calendar")
        assertEquals(2, calls.size)
        assertFalse(calls[0].query.contains("cursor"))
        assertTrue(calls[0].query.contains("limit=100"))
        assertTrue(calls[1].query.contains("cursor=c2"))
        assertFalse(calls[0].query.contains("provider_staff_id"))
    }

    @Test fun `book sends the acting role, the key and a strict body`() = runBlocking {
        fake.on("POST", "/branches/$branch/appointments", Answer.Reply(201, """{"data":${appointmentJson("a9")},"operation_id":"o","request_id":"r"}"""))
        val created = fake.api.book(
            branch,
            ActingRole.trainer,
            BookBody(provider_staff_id = "s1", appointment_type_id = "t1", starts_at = "2026-11-02T07:00:00Z"),
            Mutation("k".repeat(32)),
        )
        assertEquals("a9", created.id)
        val req = fake.requestsTo("POST", "/branches/$branch/appointments").single()
        assertEquals("trainer", req.headers["x-acting-role"])
        assertEquals("k".repeat(32), req.headers["idempotency-key"])
        val body: JsonObject = Json.parseToJsonElement(req.body).jsonObject
        assertFalse(body.containsKey("member_id"))
        assertFalse(body.containsKey("duration_minutes"))
        assertFalse(body.containsKey("overlap_confirmation"))
        assertEquals("s1", body["provider_staff_id"]!!.jsonPrimitive.content)
        assertEquals(setOf("provider_staff_id", "appointment_type_id", "starts_at"), body.keys)
    }

    @Test fun `an overlap problem carries its token and conflicts`() = runBlocking {
        fake.on(
            "POST",
            "/branches/$branch/appointments",
            Answer.problem(
                409,
                "MEMBER_OVERLAP_CONFIRMATION_REQUIRED",
                """"overlap_confirmation":"tok-1","conflicts":[{"appointment_id":"x1","starts_at":"2026-11-02T07:00:00Z","ends_at":"2026-11-02T08:00:00Z"},{"starts_at":"2026-11-02T07:30:00Z","ends_at":"2026-11-02T08:30:00Z"}]""",
            ),
        )
        try {
            fake.api.book(branch, ActingRole.receptionist, BookBody(provider_staff_id = "s1", appointment_type_id = "t1", starts_at = "2026-11-02T07:00:00Z"), Mutation("k".repeat(32)))
            fail("expected a problem")
        } catch (p: ApiProblem) {
            assertEquals("MEMBER_OVERLAP_CONFIRMATION_REQUIRED", p.code)
            assertEquals("tok-1", p.overlapConfirmation)
            assertEquals(2, p.conflicts.size)
            assertEquals("x1", p.conflicts[0].appointment_id)
            assertNull(p.conflicts[1].appointment_id)
            assertNull(p.assignedConsultant)
        }
    }

    @Test fun `a consultant confirmation problem carries the assigned consultant`() = runBlocking {
        fake.on(
            "POST",
            "/branches/$branch/appointments",
            Answer.problem(409, "CONSULTANT_CONFIRMATION_REQUIRED", """"assigned_consultant":{"staff_id":"c1","display_name":"Gal"}"""),
        )
        try {
            fake.api.book(branch, ActingRole.receptionist, BookBody(provider_staff_id = "s1", appointment_type_id = "t1", starts_at = "2026-11-02T07:00:00Z"), Mutation("k".repeat(32)))
            fail("expected a problem")
        } catch (p: ApiProblem) {
            assertEquals(AssignedConsultant("c1", "Gal"), p.assignedConsultant)
            assertTrue(p.conflicts.isEmpty())
            assertNull(p.overlapConfirmation)
        }
    }

    @Test fun `a malformed conflict is dropped, not fatal`() = runBlocking {
        fake.on(
            "POST",
            "/branches/$branch/appointments",
            Answer.problem(409, "MEMBER_OVERLAP_CONFIRMATION_REQUIRED", """"conflicts":[{"nope":1},{"starts_at":"a","ends_at":"b"}]"""),
        )
        try {
            fake.api.book(branch, ActingRole.receptionist, BookBody(provider_staff_id = "s1", appointment_type_id = "t1", starts_at = "2026-11-02T07:00:00Z"), Mutation("k".repeat(32)))
            fail("expected a problem")
        } catch (p: ApiProblem) {
            assertEquals("MEMBER_OVERLAP_CONFIRMATION_REQUIRED", p.code)
            assertEquals(1, p.conflicts.size)
        }
    }

    @Test fun `unknown appointment values decode`() = runBlocking {
        val json = appointmentJson(
            "a1",
            actions = """["move","teleport"]""",
            colour = """{"key":"pink","source":"default"}""",
            status = "no_show",
            providerKind = "physio",
            extra = ""","hours_revision":"7","brand_new_key":{"x":1}""",
        )
        fake.on("GET", "/branches/$branch/appointments/a1", Answer.ok(json))
        val a = fake.api.appointment(branch, ActingRole.member, "a1")
        assertEquals(listOf("move", "teleport"), a.allowed_actions.map { it.value })
        assertEquals(AppointmentAllowedAction.MOVE, a.allowed_actions[0])
        assertEquals("pink", a.colour.key.value)
        assertFalse(a.colour.key == Key.BLUE)
        assertEquals("no_show", a.status.value)
        assertFalse(a.status == AppointmentStatus.CANCELLED)
        assertEquals("physio", a.provider.kind.value)
        assertFalse(a.provider.kind == AppointmentProviderKind.TRAINER)
        assertEquals("7", a.hours_revision!!.content)
    }

    @Test fun `a numeric hours revision decodes too`() = runBlocking {
        fake.on("GET", "/branches/$branch/appointments/a1", Answer.ok(appointmentJson("a1", extra = ""","hours_revision":4""")))
        assertEquals("4", fake.api.appointment(branch, ActingRole.member, "a1").hours_revision!!.content)
    }

    @Test fun `publicBranch sends no acting role and no bearer`() = runBlocking {
        fake.on("GET", "/public/branches/$branch", Answer.ok(BRANCH_JSON.let { """{"branch":$it}""" }))
        val info = fake.api.publicBranch(branch)
        assertEquals(branch, info.branch_id)
        val req = fake.requestsTo("GET", "/public/branches/$branch").single()
        assertNull(req.headers["x-acting-role"])
        assertNull(req.headers["authorization"])
        assertNull(req.headers["idempotency-key"])
    }

    @Test fun `myCard unwraps the card`() = runBlocking {
        fake.on(
            "GET",
            "/branches/$branch/me/card",
            Answer.ok("""{"card":{"staff_id":"s1","display_name":"Noa","roles":["trainer"],"bio":null,"photo":null,"background":null,"certificates":[],"social_links":[],"phone":null,"version":0}}"""),
        )
        val card = fake.api.myCard(branch, ActingRole.trainer)
        assertEquals("Noa", card.display_name)
        assertEquals("trainer", fake.requestsTo("GET", "/branches/$branch/me/card").single().headers["x-acting-role"])
    }

    @Test fun `appointments list carries its filters and the cursor`() = runBlocking {
        fake.on("GET", "/branches/$branch/appointments", page(listOf(appointmentJson("a1")), "n1"))
        val r = fake.api.appointments(branch, ActingRole.member, AppointmentQuery(view = "history", limit = 20, cursor = "c1"))
        assertEquals("n1", r.page!!.next_cursor)
        val q = fake.requestsTo("GET", "/branches/$branch/appointments").single().query
        assertTrue(q, q.contains("view=history") && q.contains("limit=20") && q.contains("cursor=c1"))
        assertFalse(q.contains("member_id"))
    }

    @Test fun `appointmentTypes reads every page`() = runBlocking {
        val type = { id: String ->
            """{"id":"$id","branch_id":"$branch","kind":"trainer_session","name_he":"x","name_en":null,"color":"blue","default_duration_minutes":60,"enabled":true,"version":1}"""
        }
        fake.on("GET", "/branches/$branch/appointment-types", page(listOf(type("t1")), "c2"), page(listOf(type("t2")), null))
        assertEquals(listOf("t1", "t2"), fake.api.appointmentTypes(branch, ActingRole.manager).map { it.id })
        assertTrue(fake.requestsTo("GET", "/branches/$branch/appointment-types")[1].query.contains("cursor=c2"))
    }

    @Test fun `availability tolerates a response without offered starts`() = runBlocking {
        fake.on(
            "GET",
            "/branches/$branch/availability",
            Answer.ok("""{"provider_staff_id":"s1","appointment_type_id":"t1","duration_minutes":60,"timezone":"Asia/Jerusalem","from":"a","to":"b","free_windows":[],"eligibility":{"bookable":true,"reason_codes":[]}}"""),
        )
        val r = fake.api.availability(branch, ActingRole.member, AvailabilityQuery("s1", "t1", "2026-11-01T00:00:00Z", "2026-11-08T00:00:00Z", durationMinutes = 45))
        assertNull(r.offered_starts)
        val q = fake.requestsTo("GET", "/branches/$branch/availability").single().query
        assertTrue(q, q.contains("provider_staff_id=s1") && q.contains("duration_minutes=45"))
        assertFalse(q.contains("member_id"))
    }

    @Test fun `providers and preparedReminder send only what is set`() = runBlocking {
        fake.on("GET", "/branches/$branch/providers", page(emptyList(), null))
        fake.api.providers(branch, ActingRole.member, kind = "trainer")
        assertEquals("kind=trainer", fake.requestsTo("GET", "/branches/$branch/providers").single().query)
        fake.on("GET", "/branches/$branch/appointments/a1/prepared-whatsapp-reminder", Answer.ok("""{"whatsapp_url":"u","prepared_text":"t","delivery_status":"not_tracked"}"""))
        fake.api.preparedReminder(branch, ActingRole.trainer, "a1", "he", null)
        assertEquals("language=he", fake.requestsTo("GET", "/branches/$branch/appointments/a1/prepared-whatsapp-reminder").single().query)
    }

    private companion object {
        const val BRANCH_JSON = """{"branch_id":"b1","name_he":"x","name_en":"y","address_he":"a","address_en":"b","location":null,"map_links":null,
            "phones":{"customer_service":null,"whatsapp":null},"whatsapp_url":null,"background":null,"gallery":[],
            "hours":{"timezone":"Asia/Jerusalem","days":[]},"version":1}"""
    }

    @Test fun `searchAppointments sends search, limit and cursor to appointment-search`() = runBlocking {
        val hit = """{"kind":"appointment","upcoming":true,"appointment":${appointmentJson("a1")}}"""
        fake.on("GET", "/branches/$branch/appointment-search", page(listOf(hit), "c2"))
        val first = fake.api.searchAppointments(branch, ActingRole.manager, "da")
        assertEquals("a1", first.data.single().appointment?.id)
        assertEquals("c2", first.page?.next_cursor)
        fake.api.searchAppointments(branch, ActingRole.manager, "dana b", cursor = "c2", limit = 5)
        val calls = fake.requestsTo("GET", "/branches/$branch/appointment-search")
        assertEquals("manager", calls[0].headers["x-acting-role"])
        val q0 = calls[0].query.split('&').toSet()
        assertTrue(q0.contains("search=da"))
        assertTrue(q0.contains("limit=30"))
        assertFalse(calls[0].query.contains("cursor"))
        val q1 = calls[1].query.split('&').toSet()
        assertTrue(q1.contains("cursor=c2"))
        assertTrue(q1.contains("limit=5"))
        assertTrue(java.net.URLDecoder.decode(calls[1].query, "UTF-8").contains("search=dana b"))
    }
}
