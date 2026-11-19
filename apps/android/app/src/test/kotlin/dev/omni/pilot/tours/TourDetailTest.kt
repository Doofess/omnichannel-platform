package dev.omni.pilot.tours

import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.isOn
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import dev.omni.pilot.ui.assertWhatsAppLogo
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.staff.ToursFixtures
import dev.omni.pilot.appointments.staff.ToursFixtures.BASE
import dev.omni.pilot.appointments.staff.ToursFixtures.GIVERS
import dev.omni.pilot.appointments.staff.ToursFixtures.tour
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.setOmni
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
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
class TourDetailTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val path = "$BASE/t1"
    private val opened = mutableListOf<String>()
    private var canOpen = true

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun vm(me: Me = ToursFixtures.receptionist(), role: ActingRole = ActingRole.receptionist, keys: Iterator<String> = generateSequence(1) { it + 1 }.map { "k$it" }.iterator()) =
        TourDetailViewModel(
            fake.api, ActingContext(fake.api, "b1", role, me), "t1",
            external = { url -> opened += url; canOpen }, scope = appScope(), newKey = { keys.next() },
        )

    private fun body(route: String): kotlinx.serialization.json.JsonObject =
        Json.parseToJsonElement(fake.requestsTo("POST", "$path/$route").last().body).jsonObject

    private fun serve(t: String = tour()) {
        fake.on("GET", path, Answer.ok(t))
        fake.on("GET", GIVERS, page(emptyList()))
    }

    // ---- WhatsApp

    @Test fun `WhatsApp asks for the chosen language and opens only an https link`() = runBlocking {
        serve()
        fake.on("GET", "$path/prepared-whatsapp", ToursFixtures.prepared())
        val vm = vm()
        vm.load()
        vm.whatsapp("en")
        assertEquals("language=en", fake.requestsTo("GET", "$path/prepared-whatsapp").last().query)
        assertEquals(listOf("https://wa.me/972501112222?text=hi"), opened)
        assertTrue(vm.extras.value.whatsappOpened)
        vm.whatsapp("he")
        assertEquals("language=he", fake.requestsTo("GET", "$path/prepared-whatsapp").last().query)

        opened.clear()
        fake.on("GET", "$path/prepared-whatsapp", ToursFixtures.prepared("http://wa.me/1"))
        vm.whatsapp("he")
        assertTrue("an http link is never handed on", opened.isEmpty())
        assertNotNull(vm.extras.value.error)
    }

    @Test fun `a phone without WhatsApp says so`() = runBlocking {
        serve()
        canOpen = false
        fake.on("GET", "$path/prepared-whatsapp", ToursFixtures.prepared())
        val vm = vm()
        vm.load()
        vm.whatsapp("he")
        assertTrue(vm.extras.value.whatsappMissing)
        assertFalse(vm.extras.value.whatsappOpened)
    }

    // ---- cancel

    @Test fun `cancel needs a reason, and the note goes only with Other`() = runBlocking {
        serve()
        fake.on("POST", "$path/cancel", Answer.ok(tour(status = "cancelled", cancelReason = "other", cancelNote = "rain", version = 2)))
        val vm = vm()
        vm.load()
        vm.openCancel()
        vm.confirmCancel()
        assertTrue("no reason, nothing sent", fake.requestsTo("POST", "$path/cancel").isEmpty())
        assertTrue(vm.extras.value.cancel!!.reasonMissing)
        vm.setCancelReason("guest_no_answer")
        vm.setCancelNote("typed before switching")
        vm.setCancelReason("guest_no_answer")
        vm.confirmCancel()
        var b = body("cancel")
        assertEquals("guest_no_answer", b.getValue("reason").jsonPrimitive.content)
        assertFalse("a note is only allowed with other", b.containsKey("note"))
        assertEquals(1, b.getValue("expected_version").jsonPrimitive.content.toInt())
    }

    @Test fun `Other sends the trimmed note`() = runBlocking {
        serve()
        fake.on("POST", "$path/cancel", Answer.ok(tour(status = "cancelled", cancelReason = "other", version = 2)))
        val vm = vm()
        vm.load()
        vm.openCancel()
        vm.setCancelReason("other")
        vm.setCancelNote("  rain  ")
        vm.confirmCancel()
        val b = body("cancel")
        assertEquals("other", b.getValue("reason").jsonPrimitive.content)
        assertEquals("rain", b.getValue("note").jsonPrimitive.content)
        assertNull(vm.extras.value.cancel)
    }

    // ---- move

    @Test fun `move sends the new start and the version, a manager may change the giver`() = runBlocking {
        fake.on("GET", path, Answer.ok(tour(version = 3)))
        fake.on("GET", GIVERS, page(listOf(ToursFixtures.giver("g1", "Dana R", free = true), ToursFixtures.giver("g2", "Eli R", free = true))))
        fake.on("POST", "$path/move", Answer.ok(tour(version = 4)))
        val vm = vm(ToursFixtures.manager(), ActingRole.manager)
        vm.load()
        vm.openMove()
        val form = vm.extras.value.move!!
        assertEquals("10:00-10:10", form.slot.rangeText())
        vm.moveStep(1)
        vm.moveGiver("g2")
        vm.confirmMove()
        val b = body("move")
        assertEquals("2026-11-02T08:05:00Z", b.getValue("starts_at").jsonPrimitive.content)
        assertEquals("g2", b.getValue("giver_staff_id").jsonPrimitive.content)
        assertEquals(3, b.getValue("expected_version").jsonPrimitive.content.toInt())
        // the move form asks for the givers with the tour's id, so its own time is left out of its giver's busy flag
        assertTrue(fake.requestsTo("GET", GIVERS).last().query.contains("tour_id=t1"))
    }

    @Test fun `a receptionist moves without naming a giver`() = runBlocking {
        serve()
        fake.on("POST", "$path/move", Answer.ok(tour(version = 2)))
        val vm = vm()
        vm.load()
        vm.openMove()
        vm.moveStep(2)
        vm.confirmMove()
        assertFalse(body("move").containsKey("giver_staff_id"))
    }

    // ---- correct and marks

    @Test fun `correcting the details normalises the phone and sends the version`() = runBlocking {
        serve()
        fake.on("POST", "$path/guest", Answer.ok(tour(guest = "Gaia" to "+972509998888", version = 2)))
        val vm = vm()
        vm.load()
        vm.openCorrect()
        assertEquals("Guy", vm.extras.value.correct!!.name)
        vm.setCorrectName("Gaia")
        vm.setCorrectPhone("050-9998888")
        vm.confirmCorrect()
        val b = body("guest")
        assertEquals("+972509998888", b.getValue("guest_phone_e164").jsonPrimitive.content)
        assertEquals("Gaia", b.getValue("guest_name").jsonPrimitive.content)
        assertNull(vm.extras.value.correct)
    }

    @Test fun `marks send attended true, false or an explicit null, and joined`() = runBlocking {
        serve(tour(startsAt = "2026-10-01T08:00:00Z", endsAt = "2026-10-01T08:10:00Z"))
        fake.on("POST", "$path/marks", Answer.ok(tour(attended = true, version = 2)))
        val vm = vm()
        vm.load()
        vm.setAttended(true)
        assertEquals("true", body("marks").getValue("attended").jsonPrimitive.content)
        vm.setAttended(false)
        assertEquals("false", body("marks").getValue("attended").jsonPrimitive.content)
        vm.setAttended(null)
        assertEquals(JsonNull, body("marks").getValue("attended"))
        vm.setJoined(true)
        val b = body("marks")
        assertEquals("true", b.getValue("joined").jsonPrimitive.content)
        assertFalse(b.containsKey("attended"))
    }

    // ---- screen

    private fun show(t: String, me: Me = ToursFixtures.receptionist(), role: ActingRole = ActingRole.receptionist) {
        serve(t)
        val vm = vm(me, role)
        rule.setOmni { TourDetailScreen(vm) }
        rule.waitUntil(5_000) { exists("tour-detail-time") || exists("tour-gone") }
    }

    @Test fun `the buttons follow allowed_actions, and there is no call button`() {
        show(tour(actions = listOf("cancel")))
        assertTrue(exists("tour-cancel-open"))
        for (tag in listOf("tour-move-open", "tour-correct-open", "tour-whatsapp-he", "tour-whatsapp-en", "tour-attended", "tour-joined", "tour-call")) {
            assertFalse(tag, exists(tag))
        }
    }

    @Test fun `a full set of actions shows everything but a call`() {
        show(tour())
        for (tag in listOf("tour-move-open", "tour-cancel-open", "tour-correct-open", "tour-whatsapp-he", "tour-whatsapp-en", "tour-attended", "tour-joined")) {
            assertTrue(tag, exists(tag))
        }
        assertFalse(exists("tour-call"))
        rule.assertWhatsAppLogo("tour-whatsapp-he")
        rule.assertWhatsAppLogo("tour-whatsapp-en")
    }

    @Test fun `an erased tour shows the erased line and its marks, but no WhatsApp or correct button`() {
        show(tour(guest = null, attended = false, joined = true, joinedSource = "auto", cancelReason = null))
        assertTrue(exists("tour-erased"))
        assertTrue(exists("tour-attended"))
        rule.onNodeWithTag("tour-attended").assertIsOff().assertTextEquals("לא הגיע")
        rule.onNodeWithTag("tour-joined").assertIsOn().assertTextEquals("נרשם")
        assertFalse(exists("tour-whatsapp-he"))
        assertFalse(exists("tour-correct-open"))
        assertTrue("an auto-joined tour says so", exists("tour-joined-auto"))
    }

    // ---- the arrival and joined switches

    @Test fun `an unmarked tour's arrival switch is off and reads לא הגיע`() {
        show(tour(attended = null))
        rule.onNodeWithTag("tour-attended").performScrollTo().assertIsOff().assertTextEquals("לא הגיע")
        rule.onNodeWithTag("tour-joined").performScrollTo().assertIsOff().assertTextEquals("לא נרשם")
    }

    @Test fun `turning arrival on sends attended true and the label reads הגיע`() {
        show(tour(attended = null))
        // a write tells the screen to re-read, so the server now answers with the marked tour
        fake.on("POST", "$path/marks", Answer.ok(tour(attended = true, version = 2)))
        fake.on("GET", path, Answer.ok(tour(attended = true, version = 2)))
        rule.onNodeWithTag("tour-attended").performScrollTo().performClick()
        rule.waitUntil(5_000) { fake.requestsTo("POST", "$path/marks").isNotEmpty() }
        assertEquals("true", body("marks").getValue("attended").jsonPrimitive.content)
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("tour-attended") and isOn()).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("tour-attended").assertTextEquals("הגיע")
    }

    @Test fun `turning arrival off after on sends attended false, not null`() {
        show(tour(attended = true))
        fake.on("POST", "$path/marks", Answer.ok(tour(attended = false, version = 2)))
        rule.onNodeWithTag("tour-attended").performScrollTo().assertIsOn().assertTextEquals("הגיע").performClick()
        rule.waitUntil(5_000) { fake.requestsTo("POST", "$path/marks").isNotEmpty() }
        assertEquals("false", body("marks").getValue("attended").jsonPrimitive.content)
    }

    @Test fun `the joined switch reads נרשם or לא נרשם and sends joined`() {
        show(tour(joined = false))
        fake.on("POST", "$path/marks", Answer.ok(tour(joined = true, version = 2)))
        fake.on("GET", path, Answer.ok(tour(joined = true, version = 2)))
        rule.onNodeWithTag("tour-joined").performScrollTo().assertIsOff().assertTextEquals("לא נרשם").performClick()
        rule.waitUntil(5_000) { fake.requestsTo("POST", "$path/marks").isNotEmpty() }
        val b = body("marks")
        assertEquals("true", b.getValue("joined").jsonPrimitive.content)
        assertFalse(b.containsKey("attended"))
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("tour-joined") and isOn()).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("tour-joined").assertTextEquals("נרשם")
    }

    @Test fun `the old arrival and joined choices are gone`() {
        show(tour())
        for (tag in listOf("tour-attended-came", "tour-attended-didnt", "tour-attended-unmarked", "tour-joined-yes", "tour-joined-no")) {
            assertFalse(tag, exists(tag))
        }
    }

    @Test fun `the screen opens the cancel window and the reason chips show the note only for Other`() {
        show(tour())
        rule.onNodeWithTag("tour-cancel-open").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("tour-cancel-dialog") }
        assertFalse(exists("tour-cancel-note"))
        rule.onNodeWithTag("tour-reason-other").performClick()
        rule.waitUntil(5_000) { exists("tour-cancel-note") }
    }

    @Test fun `there is no Back button, Android back is left to the host`() {
        show(tour(actions = listOf("cancel")))
        rule.onNodeWithTag("tour-back").assertDoesNotExist()
    }
}
