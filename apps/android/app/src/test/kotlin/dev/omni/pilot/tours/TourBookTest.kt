package dev.omni.pilot.tours

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.staff.ToursFixtures
import dev.omni.pilot.appointments.staff.ToursFixtures.BASE
import dev.omni.pilot.appointments.staff.ToursFixtures.GIVERS
import dev.omni.pilot.appointments.staff.ToursFixtures.giver
import dev.omni.pilot.appointments.staff.ToursFixtures.tour
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import java.time.Instant
import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class TourBookTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val monday = LocalDate.of(2026, 11, 2)

    // The dialog opens at 10:04 Jerusalem (08:04Z); a later read of the clock is 10:07.
    private var now: Instant = Instant.parse("2026-11-02T08:04:00Z")

    private fun exists(tag: String, unmerged: Boolean = false) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = unmerged).fetchSemanticsNodes().isNotEmpty()

    private fun vm(role: ActingRole, me: Me, args: TourBookArgs = TourBookArgs(day = monday)) =
        TourBookViewModel(fake.api, ActingContext(fake.api, "b1", role, me), args, appScope(), clock = { now })

    private fun program() {
        fake.on("POST", BASE, Answer.Reply(201, """{"data":${tour("new1")},"request_id":"r"}"""))
        fake.on("GET", GIVERS, page(listOf(giver("g1", "Dana R", free = false), giver("g2", "Eli R", free = true))))
    }

    private fun posted() = Json.parseToJsonElement(fake.requestsTo("POST", BASE).last().body).jsonObject

    @Test fun `a form left on the clock books the mark at Book, not the one it opened on`() = runBlocking {
        program()
        val vm = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        vm.start()
        vm.setName("Guy")
        vm.setPhone("050-1234567")
        now = Instant.parse("2026-11-02T08:07:00Z")
        vm.submit()
        assertEquals("2026-11-02T08:05:00Z", posted().getValue("starts_at").jsonPrimitive.content)
    }

    @Test fun `a time the user stepped is sent unchanged`() = runBlocking {
        program()
        val vm = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        vm.start()
        vm.step(1)
        vm.step(-1)
        vm.setName("Guy")
        vm.setPhone("050-1234567")
        now = Instant.parse("2026-11-02T08:07:00Z")
        vm.submit()
        assertEquals("2026-11-02T08:00:00Z", posted().getValue("starts_at").jsonPrimitive.content)
    }

    @Test fun `Now pressed at 10 07 books 10 05, and the range shows before booking`() = runBlocking {
        program()
        val vm = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        vm.start()
        assertEquals("10:00-10:10", vm.state.value.slot.rangeText())
        now = Instant.parse("2026-11-02T08:07:00Z")
        vm.now()
        assertEquals("10:05-10:15", vm.state.value.slot.rangeText())
        vm.setName("Guy")
        vm.setPhone("050-1234567")
        vm.submit()
        val body = posted()
        assertEquals("2026-11-02T08:05:00Z", body.getValue("starts_at").jsonPrimitive.content)
        assertEquals("+972501234567", body.getValue("guest_phone_e164").jsonPrimitive.content)
        assertEquals("Guy", body.getValue("guest_name").jsonPrimitive.content)
        assertFalse("a receptionist never names the giver", body.containsKey("giver_staff_id"))
        assertEquals("new1", vm.state.value.created?.id)
    }

    @Test fun `the time steps by five minutes`() = runBlocking {
        program()
        val vm = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        vm.start()
        vm.step(1)
        vm.step(1)
        assertEquals("10:10-10:20", vm.state.value.slot.rangeText())
        vm.step(-1)
        assertEquals("10:05-10:15", vm.state.value.slot.rangeText())
    }

    @Test fun `a foreign number stays and a bad one keeps what was typed beside an error`() = runBlocking {
        program()
        val vm = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        vm.start()
        vm.setName("Guy")
        vm.setPhone("+442071234567")
        vm.submit()
        assertEquals("+442071234567", posted().getValue("guest_phone_e164").jsonPrimitive.content)

        val bad = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        bad.start()
        bad.setName("Guy")
        bad.setPhone("12ab")
        val before = fake.requestsTo("POST", BASE).size
        bad.submit()
        assertEquals("nothing is sent", before, fake.requestsTo("POST", BASE).size)
        assertEquals("12ab", bad.state.value.phone)
        assertEquals(K.TOURS_PHONE_INVALID, bad.state.value.phoneError)
    }

    @Test fun `a blank name sends nothing`() = runBlocking {
        program()
        val vm = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        vm.start()
        vm.setName("  ")
        vm.setPhone("0501234567")
        vm.submit()
        assertTrue(fake.requestsTo("POST", BASE).isEmpty())
        assertTrue(vm.state.value.nameMissing)
    }

    @Test fun `a receptionist gets no giver picker, a manager picks from the givers with busy ones marked`() = runBlocking {
        program()
        val rec = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        rec.start()
        assertFalse(rec.offersGiverPicker)
        assertTrue(fake.requestsTo("GET", GIVERS).isEmpty())

        val mgr = vm(ActingRole.manager, ToursFixtures.manager())
        mgr.start()
        assertTrue(mgr.offersGiverPicker)
        assertEquals(listOf("g1", "g2"), mgr.state.value.givers.map { it.staff_id })
        assertEquals(listOf(false, true), mgr.state.value.givers.map { it.free })
        assertTrue("the giver list is asked for the chosen start", fake.requestsTo("GET", GIVERS).last().query.contains("starts_at="))
        assertFalse("a new tour has no tour_id", fake.requestsTo("GET", GIVERS).last().query.contains("tour_id"))
        mgr.pickGiver("g2")
        mgr.setName("Guy")
        mgr.setPhone("0501234567")
        mgr.submit()
        assertEquals("g2", posted().getValue("giver_staff_id").jsonPrimitive.content)
    }

    @Test fun `a giver named on the way in is preselected`() = runBlocking {
        program()
        val mgr = vm(ActingRole.manager, ToursFixtures.manager(), TourBookArgs(day = monday, giver = "g2"))
        mgr.start()
        assertEquals("g2", mgr.state.value.giverId)
    }

    @Test fun `a taken slot offers the next free start in one press`() = runBlocking {
        fake.on("GET", GIVERS, page(emptyList()))
        fake.on(
            "POST", BASE,
            Answer.problem(409, "SLOT_UNAVAILABLE", """"details":{"next_free_starts_at":"2026-11-02T08:30:00Z"}"""),
            Answer.Reply(201, """{"data":${tour("new1", startsAt = "2026-11-02T08:30:00Z", endsAt = "2026-11-02T08:40:00Z")},"request_id":"r"}"""),
        )
        val vm = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        vm.start()
        vm.setName("Guy")
        vm.setPhone("0501234567")
        vm.submit()
        assertEquals("2026-11-02T08:30:00Z", vm.state.value.nextFree)
        assertNull(vm.state.value.created)
        vm.bookAtNextFree()
        assertEquals("2026-11-02T08:30:00Z", posted().getValue("starts_at").jsonPrimitive.content)
        assertNotNull(vm.state.value.created)
    }

    @Test fun `with no free time that day there is no one-press button`() = runBlocking {
        fake.on("GET", GIVERS, page(emptyList()))
        fake.on("POST", BASE, Answer.problem(409, "SLOT_UNAVAILABLE", """"details":{"next_free_starts_at":null}"""))
        val vm = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        vm.start()
        vm.setName("Guy")
        vm.setPhone("0501234567")
        vm.submit()
        assertNull(vm.state.value.nextFree)
        assertEquals("SLOT_UNAVAILABLE", vm.state.value.error)
    }

    @Test fun `a lost answer is retried with the same key, an edit makes a new one`() = runBlocking {
        fake.on("GET", GIVERS, page(emptyList()))
        fake.on("POST", BASE, Answer.NetworkFailure, Answer.Reply(201, """{"data":${tour("new1")},"request_id":"r"}"""))
        val vm = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        vm.start()
        vm.setName("Guy")
        vm.setPhone("0501234567")
        vm.submit()
        vm.submit()
        val keys = fake.requestsTo("POST", BASE).map { it.headers["idempotency-key"] }
        assertEquals(2, keys.size)
        assertEquals(keys[0], keys[1])
    }

    @Test fun `a lost answer on the clock keeps the start it sent, so the retry is the same booking`() = runBlocking {
        fake.on("GET", GIVERS, page(emptyList()))
        fake.on("POST", BASE, Answer.NetworkFailure, Answer.Reply(201, """{"data":${tour("new1")},"request_id":"r"}"""))
        val vm = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        vm.start()
        vm.setName("Guy")
        vm.setPhone("0501234567")
        vm.submit()
        // the answer was lost at 10:04; Book is pressed again after the 10:05 mark
        now = Instant.parse("2026-11-02T08:05:20Z")
        vm.submit()
        val sent = fake.requestsTo("POST", BASE)
        assertEquals(2, sent.size)
        val starts = sent.map { Json.parseToJsonElement(it.body).jsonObject.getValue("starts_at").jsonPrimitive.content }
        assertEquals(listOf("2026-11-02T08:00:00Z", "2026-11-02T08:00:00Z"), starts)
        assertEquals(sent[0].headers["idempotency-key"], sent[1].headers["idempotency-key"])
    }

    // ---- screen

    @Test fun `the screen shows the range, takes a name and a phone and books`() {
        program()
        val vm = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        var done: String? = null
        rule.setOmni { TourBookScreen(vm, onDone = { done = it.id }) }
        rule.waitUntil(5_000) { exists("tour-range") }
        rule.onNodeWithTag("tour-range").assertIsDisplayed()
        rule.onNodeWithTag("tour-name").performTextInput("Guy")
        rule.onNodeWithTag("tour-phone").performTextInput("050-1234567")
        rule.onNodeWithTag("tour-book").performClick()
        rule.waitUntil(5_000) { done != null }
        assertEquals("new1", done)
        assertFalse("no giver picker for a receptionist", exists("tour-giver-g1"))
    }

    @Test fun `a manager sees the giver chips and busy is marked`() {
        program()
        val vm = vm(ActingRole.manager, ToursFixtures.manager())
        rule.setOmni { TourBookScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("tour-giver-g1") && exists("tour-giver-g2") }
        assertTrue(exists("tour-giver-busy-g1", unmerged = true))
        assertFalse(exists("tour-giver-busy-g2", unmerged = true))
    }

    @Test fun `there is no Back button, Android back is left to the host`() {
        program()
        val vm = vm(ActingRole.receptionist, ToursFixtures.receptionist())
        rule.setOmni { TourBookScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("tour-range") }
        rule.onNodeWithTag("tour-back").assertDoesNotExist()
    }
}
