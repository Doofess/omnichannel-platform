package dev.omni.pilot.appointments

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.MeFixtures
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ActingContextTest {
    private val fake = FakeApi()
    private val cardPath = "/branches/b1/me/card"
    private val card = Answer.ok(
        """{"card":{"staff_id":"s1","display_name":"Noa","roles":["trainer"],"bio":null,"photo":null,"background":null,""" +
            """"certificates":[],"social_links":[],"phone":null,"version":0}}""",
    )
    private val me: Me = OmniJson.json.decodeFromString(Me.serializer(), MeFixtures.withAdmission("admitted"))

    private fun context(role: ActingRole, branch: String = "b1") = ActingContext(fake.api, branch, role, me)

    @Test fun `a member's id comes from me`() {
        assertEquals("m1", context(ActingRole.member).memberId)
        assertNull("another branch has no member id", context(ActingRole.member, branch = "other").memberId)
    }

    @Test fun `a trainer's own staff id is read once`() = runBlocking {
        fake.on("GET", cardPath, card)
        val ctx = context(ActingRole.trainer)
        assertEquals("s1", ctx.ownStaffId())
        assertEquals("s1", ctx.ownStaffId())
        assertEquals("the name comes from the same read", "Noa", ctx.ownName())
        assertEquals(1, fake.requestsTo("GET", cardPath).size)
        assertEquals("trainer", fake.requestsTo("GET", cardPath).single().headers["x-acting-role"])
    }

    @Test fun `a receptionist has no own staff id and makes no card call`() = runBlocking {
        fake.on("GET", cardPath, card)
        assertNull(context(ActingRole.receptionist).ownStaffId())
        assertNull(context(ActingRole.manager).ownStaffId())
        assertNull(context(ActingRole.member).ownStaffId())
        assertEquals(0, fake.requestsTo("GET", cardPath).size)
    }

    @Test fun `a consultant without a card has no own staff id`() = runBlocking {
        // The fake answers 404 NOT_FOUND for an unprogrammed route.
        val ctx = context(ActingRole.consultant)
        assertNull(ctx.ownStaffId())
        assertNull(ctx.ownStaffId())
        assertNull(ctx.ownName())
        assertEquals("a missing card is remembered too", 1, fake.requestsTo("GET", cardPath).size)
    }
}
