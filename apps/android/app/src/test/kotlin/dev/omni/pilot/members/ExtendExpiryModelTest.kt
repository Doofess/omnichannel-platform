package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Package
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ExtendExpiryModelTest {
    private val fake = FakeApi()
    private val path = "/branches/b1/members/m1/packages/p1/extend-expiry"
    private var conflicts = 0
    private var pkg: Package? = pkg()

    private fun pkg(expires: String = "2026-12-15", version: Int = 4): Package =
        OmniJson.json.decodeFromString(Package.serializer(), MemberPageFixtures.packageJson(expires = expires, version = version))

    private fun model() = ExtendExpiryModel(
        fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.me), appScope(), "m1", { pkg }, { conflicts++; true },
    )

    private fun body(i: Int = 0) = Json.parseToJsonElement(fake.requestsTo("POST", path)[i].body).jsonObject

    @Test fun `reason is required`() = runBlocking {
        val m = model()
        assertFalse(m.confirm())
        assertTrue(m.state.value.reasonError)
        m.setReason("   ")
        assertFalse(m.confirm())
        assertTrue(fake.requestsTo("POST", path).isEmpty())
        m.setReason("ok")
        assertFalse(m.state.value.reasonError)
    }

    @Test fun `extend sends the package version and the date`() = runBlocking {
        fake.on("POST", path, Answer.ok(MemberPageFixtures.packageJson(expires = "2027-01-15", version = 5)))
        val m = model()
        assertEquals(LocalDate.of(2027, 1, 15), m.state.value.date)
        m.setReason("  paid late  ")
        assertTrue(m.confirm())
        val b = body()
        assertEquals("2027-01-15", b["expires_on"]!!.jsonPrimitive.content)
        assertEquals("4", b["expected_version"]!!.jsonPrimitive.content)
        assertEquals("paid late", b["reason"]!!.jsonPrimitive.content)
    }

    @Test fun `the date never goes on or before the current expiry`() {
        val m = model()
        repeat(10) { m.stepExpiry(0, -1) }
        assertEquals(LocalDate.of(2026, 12, 16), m.state.value.date)
    }

    @Test fun `remove expiry sends null`() = runBlocking {
        fake.on("POST", path, Answer.ok(MemberPageFixtures.packageJson(expires = null, version = 5)))
        val m = model()
        m.setNone(true)
        m.setReason("goodwill")
        assertTrue(m.confirm())
        assertTrue(body().containsKey("expires_on"))
        assertEquals(JsonNull, body()["expires_on"])
    }

    @Test fun `extend closes when the package is gone`() {
        val m = model()
        assertFalse(m.gone)
        pkg = null
        assertTrue(m.gone)
    }

    @Test fun `version conflict reloads, keeps the reason and sends the new version next`() = runBlocking {
        fake.on("POST", path, Answer.problem(409, "VERSION_CONFLICT"), Answer.ok(MemberPageFixtures.packageJson(version = 7)))
        val m = model()
        m.setReason("because")
        assertFalse(m.confirm())
        assertEquals(1, conflicts)
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        assertEquals("because", m.state.value.reason)
        pkg = pkg(version = 6)
        assertTrue(m.confirm())
        assertEquals("6", body(1)["expected_version"]!!.jsonPrimitive.content)
        assertNotEquals(
            fake.requestsTo("POST", path)[0].headers["idempotency-key"],
            fake.requestsTo("POST", path)[1].headers["idempotency-key"],
        )
    }
}
