package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import dev.omni.pilot.testing.Answer as FakeAnswer

class ConsultantModelTest {
    private val fake = FakeApi()
    private val path = "/branches/b1/members/m1/consultant-assignments"

    private fun provider(id: String, name: String, kind: String = "consultant", enabled: Boolean = true) = OmniJson.json.decodeFromString(
        Provider.serializer(),
        """{"id":"$id","display_name":"$name","provider_profiles":[{"id":"pp$id","branch_id":"b1","kind":"$kind","enabled":$enabled}]}""",
    )

    private val all = listOf(
        provider("c1", "Gal"), provider("c2", "Dor"), provider("c3", "Off", enabled = false), provider("s1", "Noa", kind = "trainer"),
    )

    private fun model(member: () -> Member = { MemberPageFixtures.member(consultant = "c1") }) =
        ConsultantModel(fake.api, ActingContext(fake.api, "b1", ActingRole.receptionist, MemberFixtures.me), appScope(), member, all, { true })

    @Test fun `lists enabled consultants except the current one`() {
        assertEquals(listOf("c2"), model().consultants.map { it.id })
    }

    @Test fun `requires a reason and sends the consultant`() = runBlocking {
        fake.on("POST", path, FakeAnswer.ok(MemberPageFixtures.json(consultant = "c2")))
        val m = model()
        m.pick("c2")
        assertNull(m.confirm())
        assertTrue(m.state.value.reasonError)
        assertTrue(fake.requestsTo("POST", path).isEmpty())
        m.setReason("Request")
        assertEquals("Dor", m.confirm())
        val b = Json.parseToJsonElement(fake.requestsTo("POST", path)[0].body).jsonObject
        assertEquals("c2", b["consultant_staff_id"]!!.jsonPrimitive.content)
        assertEquals("1", b["expected_member_version"]!!.jsonPrimitive.content)
        assertEquals("Request", b["reason"]!!.jsonPrimitive.content)
    }

    @Test fun `a pick that goes stale after a reload is cleared and sends nothing`() = runBlocking {
        fake.on("POST", path, FakeAnswer.ok(MemberPageFixtures.json(consultant = "c2")))
        var consultant: String? = "c1"
        val m = model { MemberPageFixtures.member(consultant = consultant) }
        m.pick("c2")
        m.setReason("Request")
        // A reload shows c2 as the current consultant, so c2 is no longer on offer.
        consultant = "c2"
        assertNull(m.confirm())
        assertNull(m.state.value.picked)
        assertTrue(m.state.value.pickError)
        assertTrue(fake.requestsTo("POST", path).isEmpty())
    }
}
