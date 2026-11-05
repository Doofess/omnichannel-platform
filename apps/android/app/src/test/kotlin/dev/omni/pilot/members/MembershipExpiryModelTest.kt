package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.ui.Feedback
import java.time.LocalDate
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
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

/** The membership-expiry window's model (plan 38, Task 5; port of the desktop `MembershipExpiryDialog`). */
class MembershipExpiryModelTest {
    private val fake = FakeApi()
    private val path = "/branches/b1/members/m1/membership-expiry"
    private var today = LocalDate.of(2026, 11, 5)
    private var keys = 0
    private var reloads = 0
    private var current: Member? = MemberPageFixtures.member(membershipExpiresOn = "2027-01-20", version = 3)

    @Before fun clean() = Feedback.clear()

    private fun saved(expires: String?, version: Int = 4) =
        Answer.ok(MemberPageFixtures.json(expires = expires, version = version))

    private fun model(onConflict: suspend () -> Boolean = { reloads++; true }) = MembershipExpiryModel(
        fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(),
        { current }, onConflict, { "key-${keys++}" }, { today },
    )

    private fun body(i: Int = 0): JsonObject = Json.parseToJsonElement(fake.requestsTo("POST", path)[i].body).jsonObject

    private fun key(i: Int) = fake.requestsTo("POST", path)[i].headers["idempotency-key"]

    @Test fun `it opens on the current expiry, or on today plus one month`() {
        assertEquals("a current expiry opens on itself", LocalDate.of(2027, 1, 20), model().state.value.date)
        current = MemberPageFixtures.member(membershipExpiresOn = "2026-11-05")
        assertEquals("an expiry today opens on itself", LocalDate.of(2026, 11, 5), model().state.value.date)
        current = MemberPageFixtures.member(membershipExpiresOn = null)
        assertEquals("none opens a month ahead", LocalDate.of(2026, 12, 5), model().state.value.date)
        current = MemberPageFixtures.member(membershipExpiresOn = "2026-11-04")
        assertEquals("a passed expiry opens a month ahead, not on the past date", LocalDate.of(2026, 12, 5), model().state.value.date)
        current = MemberPageFixtures.member(membershipExpiresOn = "2020-02-29")
        assertEquals(LocalDate.of(2026, 12, 5), model().state.value.date)
        today = LocalDate.of(2026, 1, 31)
        current = MemberPageFixtures.member(membershipExpiresOn = null)
        assertEquals("a short month keeps its last day", LocalDate.of(2026, 2, 28), model().state.value.date)
    }

    @Test fun `it sends the date, the member's version and the trimmed reason`() = runBlocking {
        fake.on("POST", path, saved("2027-01-27"))
        val m = model()
        m.step(1, 0)
        m.setReason("  paid late  ")
        assertTrue(m.confirm())
        assertEquals("2027-01-27", body()["expires_on"]!!.jsonPrimitive.content)
        assertEquals("3", body()["expected_version"]!!.jsonPrimitive.content)
        assertEquals("paid late", body()["reason"]!!.jsonPrimitive.content)
    }

    @Test fun `no expiry sends expires_on null`() = runBlocking {
        fake.on("POST", path, saved(null))
        val m = model()
        m.setNone(true)
        m.setReason("lifetime")
        assertTrue(m.confirm())
        assertTrue(body().containsKey("expires_on"))
        assertEquals(JsonNull, body()["expires_on"])
    }

    @Test fun `stepping never goes below today`() {
        val m = model()
        repeat(30) { m.step(0, -1) }
        assertEquals(LocalDate.of(2026, 11, 5), m.state.value.date)
        m.step(-1, 0)
        assertEquals(LocalDate.of(2026, 11, 5), m.state.value.date)
        m.step(1, 0)
        assertEquals(LocalDate.of(2026, 11, 12), m.state.value.date)
    }

    @Test fun `a blank reason sends nothing and marks the field`() = runBlocking {
        fake.on("POST", path, saved("2027-01-20"))
        val m = model()
        assertFalse(m.confirm())
        assertTrue(m.state.value.reasonError)
        m.setReason("  ")
        assertFalse(m.confirm())
        assertTrue(fake.requestsTo("POST", path).isEmpty())
    }

    @Test fun `a date that has passed by the time of the press sends nothing and says so`() = runBlocking {
        // Opened on an expiry of today; the window stayed open past midnight.
        current = MemberPageFixtures.member(membershipExpiresOn = "2026-11-05")
        fake.on("POST", path, saved("2026-11-05"))
        val m = model()
        m.setReason("x")
        today = LocalDate.of(2026, 11, 6)
        assertFalse(m.confirm())
        assertTrue(m.state.value.dateError)
        assertTrue(fake.requestsTo("POST", path).isEmpty())
        m.setNone(true)
        assertFalse(m.state.value.dateError)
        assertTrue(m.confirm())
        assertEquals(JsonNull, body()["expires_on"])
    }

    @Test fun `a lost answer whose date has passed by the retry sends nothing until the manager edits`() = runBlocking {
        // Today's expiry went out, the answer was lost, and the retry comes after midnight in Israel.
        current = MemberPageFixtures.member(membershipExpiresOn = "2026-11-05")
        fake.on("POST", path, Answer.NetworkFailure, saved(null))
        val m = model()
        m.setReason("x")
        assertFalse(m.confirm())
        assertEquals(1, fake.requestsTo("POST", path).size)
        today = LocalDate.of(2026, 11, 6)
        assertFalse(m.confirm())
        assertTrue(m.state.value.dateError)
        assertEquals("yesterday's date is not sent again", 1, fake.requestsTo("POST", path).size)
        m.setNone(true)
        assertTrue(m.confirm())
        assertEquals(JsonNull, body(1)["expires_on"])
        assertNotEquals(key(0), key(1))
    }

    @Test fun `a VERSION_CONFLICT reloads and resends the new version under a new key`() = runBlocking {
        fake.on("POST", path, Answer.problem(409, "VERSION_CONFLICT"), saved("2027-01-20", version = 7))
        val m = model { reloads++; current = MemberPageFixtures.member(membershipExpiresOn = "2027-03-01", version = 6); true }
        m.setReason("because")
        assertFalse(m.confirm())
        assertEquals(1, reloads)
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        assertEquals("because", m.state.value.reason)
        assertEquals("the date the manager chose stays", LocalDate.of(2027, 1, 20), m.state.value.date)
        assertTrue(m.confirm())
        assertEquals("6", body(1)["expected_version"]!!.jsonPrimitive.content)
        assertEquals("2027-01-20", body(1)["expires_on"]!!.jsonPrimitive.content)
        assertNotEquals(key(0), key(1))
    }

    @Test fun `a conflict announces the member so the list reads again`() = runBlocking {
        fake.on("POST", path, Answer.problem(409, "VERSION_CONFLICT"))
        val heard = mutableListOf<String>()
        val job = launch(start = CoroutineStart.UNDISPATCHED) { MemberChanges.events.collect { heard += it } }
        try {
            val m = model()
            m.setReason("because")
            assertFalse(m.confirm())
            awaitUntil { heard.isNotEmpty() }
            assertTrue("m1" in heard)
        } finally {
            job.cancel()
        }
    }

    @Test fun `success shows the note, announces the member and a later press sends nothing`() = runBlocking {
        fake.on("POST", path, saved("2027-01-20"))
        val heard = mutableListOf<String>()
        val job = launch(start = CoroutineStart.UNDISPATCHED) { MemberChanges.events.collect { heard += it } }
        try {
            val m = model()
            m.setReason("x")
            m.submit()
            awaitUntil { m.done.value && heard.isNotEmpty() }
            assertEquals(K.FEEDBACK_MEMBERSHIP_EXPIRY, Feedback.message.value)
            assertTrue("m1" in heard)
            m.submit()
            assertFalse(m.confirm())
            assertEquals(1, fake.requestsTo("POST", path).size)
        } finally {
            job.cancel()
        }
    }

    @Test fun `the window is gone once the page no longer has the member`() {
        val m = model()
        assertFalse(m.gone)
        current = null
        assertTrue(m.gone)
    }
}
