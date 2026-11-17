package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.staff.StaffFixtures
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.ui.Feedback
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** The names window's model (L16, Task 9): the member page's and the staff row's copy. */
class EditNamesModelTest {
    private val fake = FakeApi()
    private val path = "/branches/b1/members/m1/names"
    private var keys = 0
    private var reloads = 0
    private var current: Member? = MemberPageFixtures.member(version = 3, nameHe = "דנה", nameEn = "Dana")

    @Before fun clean() = Feedback.clear()

    private fun saved(version: Int = 4) = Answer.ok(MemberPageFixtures.json(version = version, nameHe = "דנה", nameEn = "Dana"))

    private fun model(onConflict: suspend () -> Boolean = { reloads++; true }) = EditNamesModel(
        fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(),
        { current?.let { NamesSubject.Member(it) } }, onConflict, newKey = { "key-${keys++}" },
    )

    private fun body(i: Int = 0): JsonObject = Json.parseToJsonElement(fake.requestsTo("PATCH", path)[i].body).jsonObject

    private fun key(i: Int) = fake.requestsTo("PATCH", path)[i].headers["idempotency-key"]

    @Test fun `prefills both fields`() {
        val m = model()
        assertEquals("דנה", m.state.value.nameHe)
        assertEquals("Dana", m.state.value.nameEn)
    }

    @Test fun `keeps an unchanged legacy name`() = runBlocking {
        current = MemberPageFixtures.member(version = 3, nameHe = "דנה Cohen", nameEn = null)
        fake.on("PATCH", path, saved())
        val m = model()
        m.setNameEn("Dana")
        assertTrue(m.confirm())
        assertEquals("דנה Cohen", body()["name_he"]!!.jsonPrimitive.content)
        assertEquals("Dana", body()["name_en"]!!.jsonPrimitive.content)
        assertEquals("3", body()["expected_member_version"]!!.jsonPrimitive.content)
    }

    @Test fun `sends null for a cleared field`() = runBlocking {
        fake.on("PATCH", path, saved())
        val m = model()
        m.setNameEn("")
        assertTrue(m.confirm())
        assertEquals(JsonNull, body()["name_en"])
        assertEquals("דנה", body()["name_he"]!!.jsonPrimitive.content)
    }

    @Test fun `both fields empty sends nothing`() = runBlocking {
        fake.on("PATCH", path, saved())
        val m = model()
        m.setNameHe("")
        m.setNameEn("")
        assertFalse(m.confirm())
        assertTrue(m.state.value.missing)
        assertTrue(fake.requestsTo("PATCH", path).isEmpty())
    }

    @Test fun `version conflict reloads`() = runBlocking {
        fake.on("PATCH", path, Answer.problem(409, "VERSION_CONFLICT"), saved(version = 7))
        val m = model { reloads++; current = MemberPageFixtures.member(version = 6, nameHe = "דנה", nameEn = "Dana"); true }
        m.setNameEn("Danny")
        assertFalse(m.confirm())
        assertEquals(1, reloads)
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        assertEquals("Danny", m.state.value.nameEn)
        assertTrue(m.confirm())
        assertEquals("6", body(1)["expected_member_version"]!!.jsonPrimitive.content)
        assertNotEquals(key(0), key(1))
    }

    @Test fun `name invalid shows error`() = runBlocking {
        fake.on("PATCH", path, Answer.problem(400, "NAME_INVALID"))
        val m = model()
        m.setNameEn("Danny")
        assertFalse(m.confirm())
        assertEquals("NAME_INVALID", m.state.value.error)
        assertEquals("Danny", m.state.value.nameEn)
    }

    @Test fun `success shows the note`() = runBlocking {
        fake.on("PATCH", path, saved())
        val m = model()
        m.setNameEn("Danny")
        assertTrue(m.confirm())
        assertEquals(K.FEEDBACK_NAMES, Feedback.message.value)
    }

    @Test fun `a staff row sends expected_version`() = runBlocking {
        val sp = "/branches/b1/staff/s1/names"
        fake.on("PATCH", sp, Answer.ok(StaffFixtures.row("s1", 1, "Noa", listOf("trainer"), version = 3)))
        var done = 0
        val row = dev.omni.pilot.api.OmniJson.json.decodeFromString(
            dev.omni.pilot.api.model.StaffRow.serializer(), StaffFixtures.row("s1", 1, "Noa", listOf("trainer"), version = 2, nameHe = "נועה"),
        )
        val m = EditNamesModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(),
            { NamesSubject.Staff(row) }, { true }, onDone = { done++ }, newKey = { "key-${keys++}" },
        )
        m.setNameEn("Noa")
        assertTrue(m.confirm())
        val b = Json.parseToJsonElement(fake.requestsTo("PATCH", sp)[0].body).jsonObject
        assertEquals("2", b["expected_version"]!!.jsonPrimitive.content)
        assertEquals("Noa", b["name_en"]!!.jsonPrimitive.content)
        assertEquals(1, done)
    }
}
