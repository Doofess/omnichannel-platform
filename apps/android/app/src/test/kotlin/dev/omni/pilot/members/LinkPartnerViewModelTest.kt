package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.member.MemberFixtures.query
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.ui.Feedback
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import dev.omni.pilot.testing.Answer as FakeAnswer

class LinkPartnerViewModelTest {
    private val fake = FakeApi()
    private val members = "/branches/b1/members"
    private val couples = "/branches/b1/couples"

    private fun acting(role: ActingRole = ActingRole.consultant) =
        ActingContext(fake.api, "b1", role, MemberFixtures.meAllowing(role, "members.couples"))

    private fun other(id: String = "m2", name: String = "Lior", version: Int = 1): Member = OmniJson.json.decodeFromString(
        Member.serializer(),
        MemberFixtures.member().replace(""""id":"m1"""", """"id":"$id"""").replace("Dana", name).replace(""""version":1""", """"version":$version"""),
    )

    private val coupleBody =
        """{"couple":{"id":"c1","member_a":{"member_id":"m1","display_name":"Dana"},"member_b":{"member_id":"m2","display_name":"Lior"},
        |"linked_at":"2026-11-03T08:00:00.000Z","unlinked_at":null,"version":1},"members":[${MemberPageFixtures.json()},${MemberPageFixtures.json(id = "m2", name = "Lior")}]}""".trimMargin().replace("\n", "")

    private fun vm(): LinkPartnerViewModel {
        fake.on("GET", "$members/m1", FakeAnswer.ok(MemberPageFixtures.json(version = 5)))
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

    @Test fun `the pick opens the window for both and sends nothing`() = runBlocking {
        val v = vm()
        v.load()
        v.pick(other())
        assertEquals("m2", v.state.value.picked?.id)
        assertEquals("m1", v.state.value.member?.id)
        assertTrue(fake.requestsTo("POST", couples).isEmpty())
    }

    @Test fun `confirm links the pair with both versions and announces both`() = runBlocking {
        fake.on("POST", couples, FakeAnswer.Reply(201, """{"data":$coupleBody,"request_id":"r"}"""))
        Feedback.clear()
        val heard = mutableListOf<String>()
        val job = launch(start = CoroutineStart.UNDISPATCHED) { MemberChanges.events.collect { heard += it } }
        try {
            val v = vm()
            v.load()
            v.pick(other(version = 8))
            assertTrue(v.confirm())
            val body = Json.parseToJsonElement(fake.requestsTo("POST", couples).single().body).jsonObject
            assertEquals(listOf("m1", "m2"), body["member_ids"]!!.jsonArray.map { it.jsonPrimitive.content })
            assertEquals(listOf("5", "8"), body["expected_member_versions"]!!.jsonArray.map { it.jsonPrimitive.content })
            assertNull(v.state.value.picked)
            assertEquals(K.FEEDBACK_LINKED, Feedback.message.value)
            assertEquals(mapOf("a" to "Dana", "b" to "Lior"), Feedback.note.value!!.args)
            dev.omni.pilot.appointments.member.awaitUntil { heard.size >= 2 }
            assertEquals(setOf("m1", "m2"), heard.toSet())
        } finally {
            job.cancel()
        }
    }

    @Test fun `MEMBER_ALREADY_LINKED keeps the window open with the error`() = runBlocking {
        fake.on("POST", couples, FakeAnswer.problem(409, "MEMBER_ALREADY_LINKED"))
        Feedback.clear()
        val v = vm()
        v.load()
        v.pick(other())
        assertTrue(!v.confirm())
        assertEquals("m2", v.state.value.picked?.id)
        assertEquals("MEMBER_ALREADY_LINKED", v.state.value.windowError)
        assertNull(Feedback.message.value)
        v.dismiss()
        assertNull(v.state.value.picked)
        assertNull(v.state.value.windowError)
    }

    @Test fun `MEMBER_ALREADY_LINKED announces both members so the page is read again`() = runBlocking {
        fake.on("POST", couples, FakeAnswer.problem(409, "MEMBER_ALREADY_LINKED"))
        val v = vm()
        v.load()
        v.pick(other())
        val before = MemberChanges.version.value
        val heard = mutableListOf<String>()
        val job = launch(start = CoroutineStart.UNDISPATCHED) { MemberChanges.events.collect { heard += it } }
        try {
            assertTrue(!v.confirm())
            assertEquals(before + 1, MemberChanges.version.value)
            dev.omni.pilot.appointments.member.awaitUntil { heard.size >= 2 }
            assertEquals(setOf("m1", "m2"), heard.toSet())
        } finally {
            job.cancel()
        }
    }

    @Test fun `a retry after a network error reuses the key and an answer makes a new one`() = runBlocking {
        fake.on("POST", couples, FakeAnswer.NetworkFailure, FakeAnswer.problem(409, "MEMBER_ALREADY_LINKED"), FakeAnswer.problem(409, "MEMBER_ALREADY_LINKED"))
        val v = vm()
        v.load()
        v.pick(other())
        v.confirm()
        v.confirm()
        v.confirm()
        val keys = fake.requestsTo("POST", couples).map { it.headers["idempotency-key"] }
        assertEquals(keys[0], keys[1])
        assertTrue(keys[1] != keys[2])
    }

    @Test fun `a version conflict reads both members again and the next press sends the new versions`() = runBlocking {
        fake.on("POST", couples, FakeAnswer.problem(409, "VERSION_CONFLICT"), FakeAnswer.Reply(201, """{"data":$coupleBody,"request_id":"r"}"""))
        fake.on("GET", "$members/m1", FakeAnswer.ok(MemberPageFixtures.json(version = 5)), FakeAnswer.ok(MemberPageFixtures.json(version = 6)))
        fake.on("GET", "$members/m2", FakeAnswer.ok(MemberPageFixtures.json(id = "m2", name = "Lior", version = 9)))
        fake.on("GET", members, page(listOf(MemberFixtures.member())))
        val v = LinkPartnerViewModel(fake.api, acting(), appScope(), "m1", debounceMs = 0)
        v.load()
        v.pick(other(version = 8))
        assertTrue(!v.confirm())
        assertEquals("VERSION_CONFLICT", v.state.value.windowError)
        assertTrue(v.confirm())
        val sent = fake.requestsTo("POST", couples).map { Json.parseToJsonElement(it.body).jsonObject["expected_member_versions"]!!.jsonArray.map { v -> v.jsonPrimitive.content } }
        assertEquals(listOf(listOf("5", "8"), listOf("6", "9")), sent)
    }
}
