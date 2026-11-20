package dev.omni.pilot.api

import dev.omni.pilot.api.model.Key
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ColourEndpointsTest {
    private val fake = FakeApi()

    @Test fun `setAppointmentColour null sends colour_key null`() = runBlocking {
        fake.on("PUT", "/appointments/a1/my-colour", Answer.Reply(204, ""))
        fake.api.setAppointmentColour("a1", null)
        assertEquals("""{"colour_key":null}""", fake.requestsTo("PUT", "/appointments/a1/my-colour").single().body)
    }

    @Test fun `setTypeColour sends the key`() = runBlocking {
        fake.on("PUT", "/me/colours/types/t1", Answer.Reply(204, ""))
        fake.api.setTypeColour("t1", Key.TEAL)
        assertEquals("""{"colour_key":"teal"}""", fake.requestsTo("PUT", "/me/colours/types/t1").single().body)
    }

    @Test fun `colour writes send no acting role and no branch`() = runBlocking {
        fake.on("PUT", "/me/colours/types/t1", Answer.Reply(204, ""))
        fake.on("PUT", "/appointments/a1/my-colour", Answer.Reply(204, ""))
        fake.api.setTypeColour("t1", Key.BLUE)
        fake.api.setAppointmentColour("a1", Key.BERRY)
        val calls = fake.requestsTo("PUT", "/me/colours/types/t1") + fake.requestsTo("PUT", "/appointments/a1/my-colour")
        assertEquals(2, calls.size)
        for (c in calls) {
            assertNull(c.headers["x-acting-role"])
            assertFalse(c.path.contains("/branches/"))
        }
    }

    @Test fun `a 204 counts as success`() = runBlocking {
        fake.on("PUT", "/appointments/a1/my-colour", Answer.Reply(204, ""))
        fake.api.setAppointmentColour("a1", Key.GRAPHITE)
        assertEquals(1, fake.requestsTo("PUT", "/appointments/a1/my-colour").size)
    }

    @Test fun `a 200 with an empty body counts as success too`() = runBlocking {
        fake.on("PUT", "/appointments/a1/my-colour", Answer.Reply(200, ""))
        fake.on("PUT", "/me/colours/types/t1", Answer.Reply(200, ""))
        fake.api.setAppointmentColour("a1", Key.GRAPHITE)
        fake.api.setTypeColour("t1", null)
        assertEquals(1, fake.requestsTo("PUT", "/appointments/a1/my-colour").size)
        assertEquals("""{"colour_key":null}""", fake.requestsTo("PUT", "/me/colours/types/t1").single().body)
    }

    @Test fun `myColours reads types with an unknown key`() = runBlocking {
        fake.on(
            "GET",
            "/me/colours",
            Answer.ok(
                """{"types":[{"appointment_type_id":"t1","kind":"trainer_session","name_he":"אימון","name_en":null,"colour":{"key":"mauve","source":"default"}}]}""",
            ),
        )
        val out = fake.api.myColours()
        val t = out.types.single()
        assertEquals("mauve", t.colour.key.value)
        assertEquals("trainer_session", t.kind.value)
        assertEquals("t1", t.appointment_type_id)
        assertEquals(Key("mauve"), t.colour.key)
        assertEquals("default", t.colour.source.value)
    }

    @Test fun `setMemberColour sends PUT with the acting role`() = runBlocking {
        val path = "/branches/b1/members/m1/my-colour"
        fake.on("PUT", path, Answer.Reply(204, ""))
        fake.api.setMemberColour("b1", ActingRole.trainer, "m1", Key.GREEN)
        fake.api.setMemberColour("b1", ActingRole.trainer, "m1", null)
        val calls = fake.requestsTo("PUT", path)
        assertEquals("""{"colour_key":"green"}""", calls[0].body)
        assertEquals("""{"colour_key":null}""", calls[1].body)
        for (c in calls) {
            assertEquals("trainer", c.headers["x-acting-role"])
        }
    }

    @Test fun `setCoupleColour sends PUT to the couple`() = runBlocking {
        val path = "/branches/b1/couples/c1/my-colour"
        fake.on("PUT", path, Answer.Reply(204, ""))
        fake.api.setCoupleColour("b1", ActingRole.trainer, "c1", Key.PETROL)
        val call = fake.requestsTo("PUT", path).single()
        assertEquals("""{"colour_key":"petrol"}""", call.body)
        assertEquals("trainer", call.headers["x-acting-role"])
    }
}
