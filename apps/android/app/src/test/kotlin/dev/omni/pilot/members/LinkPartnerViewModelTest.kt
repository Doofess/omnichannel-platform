package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.member.MemberFixtures.query
import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.appointments.staff.StaffFixtures
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.ui.Feedback
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import dev.omni.pilot.testing.Answer as FakeAnswer

class LinkPartnerViewModelTest {
    private val fake = FakeApi()
    private val members = "/branches/b1/members"
    private val requests = "/branches/b1/couple-requests"

    private fun acting(role: ActingRole = ActingRole.consultant) = ActingContext(fake.api, "b1", role, MemberFixtures.me)

    private fun other(id: String = "m2", name: String = "Lior"): Member = OmniJson.json.decodeFromString(
        Member.serializer(),
        MemberFixtures.member().replace(""""id":"m1"""", """"id":"$id"""").replace("Dana", name),
    )

    private val requestBody =
        """{"id":"r1","state":"open","member_a":{"member_id":"m1","display_name":"Dana","answer":null,"via":null},
        |"member_b":{"member_id":"m2","display_name":"Lior","answer":null,"via":null},"requested_by_staff_id":"s9",
        |"requested_at":"2026-11-01T08:00:00.000Z","expires_at":"2026-11-08T08:00:00.000Z","couple_id":null,"version":1}""".trimMargin().replace("\n", "")

    private fun vm(): LinkPartnerViewModel {
        fake.on("GET", "$members/m1", FakeAnswer.ok(MemberPageFixtures.json()))
        fake.on("GET", members, page(listOf(MemberFixtures.member())))
        return LinkPartnerViewModel(fake.api, acting(), appScope(), "m1", debounceMs = 0)
    }

    @Test fun `narrows the search to the member's trainer`() = runBlocking {
        val v = vm()
        v.load()
        v.search("li")
        val asked = fake.requestsTo("GET", members).map { query(it.query) }
        assertTrue(asked.isNotEmpty())
        assertTrue(asked.all { it["assigned_trainer_id"] == "s1" })
        assertEquals("li", asked.last()["search"])
    }

    @Test fun `confirm sends a request naming both members`() = runBlocking {
        fake.on("POST", requests, FakeAnswer.Reply(201, """{"data":$requestBody,"request_id":"r"}"""))
        Feedback.clear()
        val v = vm()
        v.load()
        v.pick(other())
        assertEquals("m2", v.state.value.picked?.id)
        assertTrue(v.confirm())
        val ids = Json.parseToJsonElement(fake.requestsTo("POST", requests).single().body).jsonObject["member_ids"]!!.jsonArray
        assertEquals(listOf("m1", "m2"), ids.map { it.jsonPrimitive.content })
        assertNull(v.state.value.picked)
        assertEquals(K.FEEDBACK_LINK_REQUESTED, Feedback.message.value)
        assertEquals(K.PARTNER_WINDOW, Feedback.note.value!!.lines.single().key)
    }

    @Test fun `a refused request keeps the window open with the error`() = runBlocking {
        fake.on("POST", requests, FakeAnswer.problem(409, "COUPLE_TRAINER_MISMATCH"))
        Feedback.clear()
        val v = vm()
        v.load()
        v.pick(other())
        assertTrue(!v.confirm())
        assertEquals("m2", v.state.value.picked?.id)
        assertEquals("COUPLE_TRAINER_MISMATCH", v.state.value.windowError)
        assertNull(Feedback.message.value)
        v.dismiss()
        assertNull(v.state.value.picked)
        assertNull(v.state.value.windowError)
    }

    @Test fun `a retry after a network error reuses the key and an answer makes a new one`() = runBlocking {
        fake.on("POST", requests, FakeAnswer.NetworkFailure, FakeAnswer.problem(409, "MEMBER_ALREADY_LINKED"), FakeAnswer.problem(409, "MEMBER_ALREADY_LINKED"))
        val v = vm()
        v.load()
        v.pick(other())
        v.confirm()
        v.confirm()
        v.confirm()
        val keys = fake.requestsTo("POST", requests).map { it.headers["idempotency-key"] }
        assertEquals(keys[0], keys[1])
        assertTrue(keys[1] != keys[2])
    }

    @Test fun `after the link request the page shows the pending request`() = runBlocking {
        val request = MemberPageFixtures.requestJson()
        fake.on("GET", "$members/m1", FakeAnswer.ok(MemberPageFixtures.json()), FakeAnswer.ok(MemberPageFixtures.json(request = request)))
        fake.on("GET", members, page(listOf(MemberFixtures.member())))
        fake.on("GET", "$members/m1/packages", page(emptyList()))
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        fake.on("GET", "/branches/b1/me/card", FakeAnswer.ok(StaffFixtures.cardOk))
        fake.on("POST", requests, FakeAnswer.Reply(201, """{"data":$requestBody,"request_id":"r"}"""))
        val pageVm = MemberPageViewModel(fake.api, acting(), dev.omni.pilot.testing.appScope(), "m1")
        pageVm.load()
        assertNull(pageVm.state.value.member!!.open_couple_request)
        val link = LinkPartnerViewModel(fake.api, acting(), appScope(), "m1", debounceMs = 0)
        // The link screen reads the member too, so serve the same answer again for it.
        fake.on("GET", "$members/m1", FakeAnswer.ok(MemberPageFixtures.json()), FakeAnswer.ok(MemberPageFixtures.json(request = request)))
        link.load()
        val before = MemberChanges.subscribers.value
        val job = launch(Dispatchers.Default) { pageVm.watch() }
        try {
            withTimeout(5_000) { MemberChanges.subscribers.first { it > before } }
            link.pick(other())
            assertTrue(link.confirm())
            awaitUntil { pageVm.state.value.member?.open_couple_request != null }
        } finally {
            job.cancel()
        }
        assertNotNull(pageVm.state.value.member!!.open_couple_request)
    }
}
