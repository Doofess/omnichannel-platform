package dev.omni.pilot.api

import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class BranchEndpointsTest {
    private val fake = FakeApi()
    private val branch = "b1"

    private fun media(id: String, type: String = "image/jpeg") =
        """{"media_id":"$id","url":"https://files.example/$id?sig=x","expires_at":"2026-11-04T10:15:00.000Z","content_type":"$type","byte_size":1234}"""

    private fun cardJson(extra: String = "", certificate: String = "") =
        """{"staff_id":"s1","display_name":"Noa","roles":["trainer"],"bio":"Hello","photo":${media("ph")},"background":null,
        |"certificates":[{"id":"c1","title":"Level 1","file":${media("f1", "application/pdf")},"preview":${media("p1")},"position":0,"version":1$certificate}],
        |"social_links":[],"phone":null,"version":3,"media_complete":true$extra}""".trimMargin().replace("\n", "")

    @Test fun `team sends the acting role and bearer and parses rows`() = runBlocking {
        fake.on(
            "GET",
            "/branches/$branch/team",
            Answer.Reply(
                200,
                """{"data":[{"staff_id":"s1","display_name":"Noa","roles":["trainer"],"photo":null},
                |{"staff_id":"s2","display_name":"Avi","roles":["trainer","consultant"],"photo":${media("ph2")}}],
                |"page":{"next_cursor":null,"has_more":false,"as_of":"2026-11-04T00:00:00.000Z"},"request_id":"r"}""".trimMargin().replace("\n", ""),
            ),
        )
        val rows = fake.api.team(branch, ActingRole.member)
        assertEquals(listOf("s1", "s2"), rows.map { it.staff_id })
        assertNull(rows[0].photo)
        assertEquals(listOf("trainer", "consultant"), rows[1].roles.map { it.value })
        assertEquals("ph2", rows[1].photo!!.media_id)
        val req = fake.requestsTo("GET", "/branches/$branch/team").single()
        assertEquals("member", req.headers["x-acting-role"])
        assertTrue(req.headers["authorization"]!!.startsWith("Bearer "))
    }

    @Test fun `card unwraps the card and keeps hidden flags when present`() = runBlocking {
        fake.on(
            "GET",
            "/branches/$branch/staff/s1/card",
            Answer.ok("""{"card":${cardJson(""","photo_hidden":true""", ""","hidden":true""")}}"""),
        )
        val card = fake.api.card(branch, "s1", ActingRole.trainer)
        assertEquals("Noa", card.display_name)
        assertEquals(true, card.photo_hidden)
        assertEquals(true, card.certificates.single().hidden)
        assertEquals("trainer", fake.requestsTo("GET", "/branches/$branch/staff/s1/card").single().headers["x-acting-role"])
    }

    @Test fun `card leaves the hidden flags null when absent`() = runBlocking {
        fake.on("GET", "/branches/$branch/staff/s1/card", Answer.ok("""{"card":${cardJson()}}"""))
        val card = fake.api.card(branch, "s1", ActingRole.member)
        assertNull(card.photo_hidden)
        assertNull(card.hidden)
        assertNull(card.certificates.single().hidden)
        assertFalse(card.certificates.isEmpty())
    }

    @Test fun `card on a 404 NOT_FOUND throws the problem`() = runBlocking {
        fake.on("GET", "/branches/$branch/staff/s9/card", Answer.problem(404, "NOT_FOUND"))
        try {
            fake.api.card(branch, "s9", ActingRole.member)
            fail("expected ApiProblem")
        } catch (p: ApiProblem) {
            assertEquals("NOT_FOUND", p.code)
            assertEquals(404, p.status)
        }
    }
}
