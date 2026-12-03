package dev.omni.pilot.tours

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.performTextInput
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
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.hebrew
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

    // ---- the edit window

    private val MOVED = "2026-11-02T08:05:00Z"
    private val MOVED_END = "2026-11-02T08:15:00Z"

    private fun moves() = fake.requestsTo("POST", "$path/move")

    private fun guests() = fake.requestsTo("POST", "$path/guest")

    private fun version(r: dev.omni.pilot.testing.Recorded) = Json.parseToJsonElement(r.body).jsonObject.getValue("expected_version").jsonPrimitive.content.toInt()

    @Test fun `the edit window holds only the parts the viewer may change`() = runBlocking {
        serve()
        val full = vm()
        full.load()
        full.openEdit()
        val f = full.extras.value.edit!!
        assertTrue(f.moves)
        assertTrue(f.guest)
        assertEquals("Guy", f.name)
        assertEquals("10:00-10:10", f.slot.rangeText())

        serve(tour(guest = null))
        val erased = vm()
        erased.load()
        erased.openEdit()
        assertTrue("an erased guest leaves only the time", erased.extras.value.edit!!.moves)
        assertFalse(erased.extras.value.edit!!.guest)

        serve(tour(actions = listOf("edit_guest")))
        val guestOnly = vm()
        guestOnly.load()
        guestOnly.openEdit()
        assertFalse("edit_guest without move leaves only name and phone", guestOnly.extras.value.edit!!.moves)
        assertTrue(guestOnly.extras.value.edit!!.guest)

        serve(tour(actions = listOf("cancel", "mark")))
        val none = vm()
        none.load()
        none.openEdit()
        assertNull("nothing to change opens no window", none.extras.value.edit)
    }

    @Test fun `only the name changed - one guest request and the window closes`() = runBlocking {
        serve()
        fake.on("POST", "$path/guest", Answer.ok(tour(guest = "Gaia" to "+972509998888", version = 2)))
        val vm = vm()
        vm.load()
        vm.openEdit()
        vm.setEditName("Gaia")
        vm.setEditPhone("050-9998888")
        vm.confirmEdit()
        assertTrue(moves().isEmpty())
        assertEquals(1, guests().size)
        val b = body("guest")
        assertEquals("+972509998888", b.getValue("guest_phone_e164").jsonPrimitive.content)
        assertEquals("Gaia", b.getValue("guest_name").jsonPrimitive.content)
        assertEquals(1, b.getValue("expected_version").jsonPrimitive.content.toInt())
        assertNull(vm.extras.value.edit)
    }

    @Test fun `only the time changed - one move request with the giver unchanged`() = runBlocking {
        serve()
        fake.on("POST", "$path/move", Answer.ok(tour(startsAt = MOVED, endsAt = MOVED_END, version = 2)))
        val vm = vm()
        vm.load()
        vm.openEdit()
        vm.editStep(1)
        vm.confirmEdit()
        assertTrue(guests().isEmpty())
        assertEquals(1, moves().size)
        val b = body("move")
        assertEquals(MOVED, b.getValue("starts_at").jsonPrimitive.content)
        assertFalse("a receptionist never names a giver", b.containsKey("giver_staff_id"))
        assertEquals(1, b.getValue("expected_version").jsonPrimitive.content.toInt())
        assertNull(vm.extras.value.edit)
    }

    @Test fun `a guest phone saved with an impossible length stays that number - moving the time saves with no phone error`() = runBlocking {
        serve(tour(guest = "Guy" to "+97250123"))
        fake.on("POST", "$path/move", Answer.ok(tour(startsAt = MOVED, endsAt = MOVED_END, guest = "Guy" to "+97250123", version = 2)))
        val vm = vm()
        vm.load()
        vm.openEdit()
        vm.editStep(1)
        vm.confirmEdit()
        assertNull(vm.extras.value.edit?.phoneError)
        assertEquals(1, moves().size)
        assertTrue(guests().isEmpty())
        assertNull(vm.extras.value.edit)
    }

    @Test fun `a manager changes the giver with the time, and the givers are asked for with the tour's id`() = runBlocking {
        fake.on("GET", path, Answer.ok(tour(version = 3)))
        fake.on("GET", GIVERS, page(listOf(ToursFixtures.giver("g1", "Dana R", free = true), ToursFixtures.giver("g2", "Eli R", free = true))))
        fake.on("POST", "$path/move", Answer.ok(tour(version = 4)))
        val vm = vm(ToursFixtures.manager(), ActingRole.manager)
        vm.load()
        vm.openEdit()
        vm.editStep(1)
        vm.editGiver("g2")
        vm.confirmEdit()
        val b = body("move")
        assertEquals(MOVED, b.getValue("starts_at").jsonPrimitive.content)
        assertEquals("g2", b.getValue("giver_staff_id").jsonPrimitive.content)
        assertEquals(3, b.getValue("expected_version").jsonPrimitive.content.toInt())
        assertTrue(fake.requestsTo("GET", GIVERS).last().query.contains("tour_id=t1"))
    }

    @Test fun `both changed - the move first, then the guest with the version the move returned`() = runBlocking {
        serve(tour(version = 3))
        fake.on("POST", "$path/move", Answer.ok(tour(startsAt = MOVED, endsAt = MOVED_END, version = 4)))
        fake.on("POST", "$path/guest", Answer.ok(tour(startsAt = MOVED, endsAt = MOVED_END, guest = "Gaia" to "+972501112222", version = 5)))
        val vm = vm()
        vm.load()
        vm.openEdit()
        vm.editStep(1)
        vm.setEditName("Gaia")
        vm.confirmEdit()
        val posts = fake.requests.filter { it.method == "POST" }.map { it.path }
        assertEquals(listOf("$path/move", "$path/guest"), posts)
        assertEquals(3, version(moves().single()))
        assertEquals("the guest request carries the version the move returned", 4, version(guests().single()))
        assertNull(vm.extras.value.edit)
    }

    @Test fun `nothing changed - Save sends nothing and closes`() = runBlocking {
        serve()
        val vm = vm()
        vm.load()
        vm.openEdit()
        vm.confirmEdit()
        assertTrue(fake.requests.none { it.method == "POST" })
        assertNull(vm.extras.value.edit)
    }

    @Test fun `a blank name or a bad phone sends nothing, not even the move`() = runBlocking {
        serve()
        val vm = vm()
        vm.load()
        vm.openEdit()
        vm.editStep(1)
        vm.setEditName("  ")
        vm.confirmEdit()
        assertTrue(fake.requests.none { it.method == "POST" })
        assertTrue(vm.extras.value.edit!!.nameMissing)
        vm.setEditName("Gaia")
        vm.setEditPhone("12")
        vm.confirmEdit()
        assertTrue("a bad phone sends nothing, the move included", fake.requests.none { it.method == "POST" })
        assertNotNull(vm.extras.value.edit!!.phoneError)
        assertEquals("what was typed stays", "12", vm.extras.value.edit!!.phone)
    }

    @Test fun `the move fails - nothing is saved, the window stays with the error`() = runBlocking {
        serve()
        fake.on("POST", "$path/move", Answer.problem(409, "SLOT_UNAVAILABLE"))
        val vm = vm()
        vm.load()
        vm.openEdit()
        vm.editStep(1)
        vm.setEditName("Gaia")
        vm.confirmEdit()
        assertEquals(1, moves().size)
        assertTrue("the guest request waits for a saved move", guests().isEmpty())
        val form = vm.extras.value.edit!!
        assertNotNull(form.error)
        assertFalse(form.timeSaved)
    }

    @Test fun `the move is saved and the guest fails - the window stays, says so, and the next Save sends only the guest`() = runBlocking {
        serve(tour(version = 3))
        fake.on("POST", "$path/move", Answer.ok(tour(startsAt = MOVED, endsAt = MOVED_END, version = 4)))
        fake.on("POST", "$path/guest", Answer.problem(422, "VALIDATION_FAILED"), Answer.ok(tour(startsAt = MOVED, endsAt = MOVED_END, guest = "Gaia" to "+972501112222", version = 5)))
        val vm = vm()
        vm.load()
        vm.openEdit()
        vm.editStep(1)
        vm.setEditName("Gaia")
        vm.confirmEdit()
        val form = vm.extras.value.edit!!
        assertTrue("the window stays open", form.timeSaved)
        assertNotNull(form.error)
        assertEquals(4, version(guests().single()))
        vm.confirmEdit()
        assertEquals("the move is never sent twice", 1, moves().size)
        assertEquals(2, guests().size)
        assertEquals("the retry carries the saved version, never the one the window opened with", 4, version(guests().last()))
        assertNull(vm.extras.value.edit)
    }

    @Test fun `a version conflict on the guest reads the tour again, and the next Save uses the re-read version`() = runBlocking {
        fake.on("GET", path, Answer.ok(tour(version = 3)), Answer.ok(tour(startsAt = MOVED, endsAt = MOVED_END, version = 6)))
        fake.on("GET", GIVERS, page(emptyList()))
        fake.on("POST", "$path/move", Answer.ok(tour(startsAt = MOVED, endsAt = MOVED_END, version = 4)))
        fake.on("POST", "$path/guest", Answer.problem(409, "VERSION_CONFLICT"), Answer.ok(tour(startsAt = MOVED, endsAt = MOVED_END, version = 7)))
        val vm = vm()
        vm.load()
        vm.openEdit()
        vm.editStep(1)
        vm.setEditName("Gaia")
        vm.confirmEdit()
        assertTrue(vm.extras.value.edit!!.timeSaved)
        vm.confirmEdit()
        assertEquals(1, moves().size)
        assertEquals(2, guests().size)
        assertEquals(6, version(guests().last()))
    }

    private val ELEVEN = "2026-11-02T09:00:00Z"
    private val ELEVEN_END = "2026-11-02T09:10:00Z"

    @Test fun `an edit after a conflict keeps a colleague's move and sends only the guest`() = runBlocking {
        fake.on("GET", path, Answer.ok(tour(version = 1)), Answer.ok(tour(startsAt = ELEVEN, endsAt = ELEVEN_END, version = 2)))
        fake.on("GET", GIVERS, page(emptyList()))
        fake.on("POST", "$path/guest", Answer.problem(409, "VERSION_CONFLICT"), Answer.ok(tour(startsAt = ELEVEN, endsAt = ELEVEN_END, guest = "Guy" to "+972509998888", version = 3)))
        val vm = vm()
        vm.load()
        vm.openEdit()
        vm.setEditPhone("050-9998888")
        vm.confirmEdit()
        assertEquals(java.time.Instant.parse(ELEVEN), vm.extras.value.edit!!.slot.startsAt())
        vm.confirmEdit()
        assertTrue("no move request", moves().isEmpty())
        assertEquals(2, guests().size)
        assertEquals(2, version(guests().last()))
        assertEquals("+972509998888", body("guest").getValue("guest_phone_e164").jsonPrimitive.content)
    }

    @Test fun `a time the viewer chose stays after a conflict`() = runBlocking {
        fake.on("GET", path, Answer.ok(tour(version = 1)), Answer.ok(tour(startsAt = ELEVEN, endsAt = ELEVEN_END, version = 2)))
        fake.on("GET", GIVERS, page(emptyList()))
        fake.on("POST", "$path/move", Answer.problem(409, "VERSION_CONFLICT"))
        val vm = vm()
        vm.load()
        vm.openEdit()
        vm.editStep(24)
        val chosen = vm.extras.value.edit!!.slot
        vm.confirmEdit()
        assertEquals(chosen, vm.extras.value.edit!!.slot)
        assertEquals(java.time.Instant.parse("2026-11-02T10:00:00Z"), chosen.startsAt())
    }

    @Test fun `a guest erased meanwhile is not sent`() = runBlocking {
        fake.on("GET", path, Answer.ok(tour(version = 1)), Answer.ok(tour(guest = null, version = 2)))
        fake.on("GET", GIVERS, page(emptyList()))
        fake.on("POST", "$path/guest", Answer.problem(409, "VERSION_CONFLICT"))
        fake.on("POST", "$path/move", Answer.ok(tour(startsAt = MOVED, endsAt = MOVED_END, guest = null, version = 3)))
        val vm = vm()
        vm.load()
        vm.openEdit()
        vm.setEditName("Gaia")
        vm.confirmEdit()
        assertFalse(vm.extras.value.edit!!.guest)
        vm.editStep(1)
        vm.confirmEdit()
        assertEquals("the erased guest got no second request", 1, guests().size)
        assertEquals(1, moves().size)
    }

    @Test fun `a retry after a lost move answer reuses the move's key, and a lost guest answer keeps the guest's own`() = runBlocking {
        serve()
        fake.on("POST", "$path/move", Answer.NetworkFailure, Answer.ok(tour(startsAt = MOVED, endsAt = MOVED_END, version = 2)))
        fake.on("POST", "$path/guest", Answer.NetworkFailure, Answer.ok(tour(startsAt = MOVED, endsAt = MOVED_END, guest = "Gaia" to "+972501112222", version = 3)))
        val vm = vm()
        vm.load()
        vm.openEdit()
        vm.editStep(1)
        vm.setEditName("Gaia")
        vm.confirmEdit()
        vm.confirmEdit()
        assertEquals(2, moves().size)
        assertEquals(moves()[0].headers["idempotency-key"], moves()[1].headers["idempotency-key"])
        vm.confirmEdit()
        assertEquals("the saved move is not sent again", 2, moves().size)
        assertEquals(2, guests().size)
        assertEquals(guests()[0].headers["idempotency-key"], guests()[1].headers["idempotency-key"])
        assertTrue("the two intents have their own keys", moves()[0].headers["idempotency-key"] != guests()[0].headers["idempotency-key"])
        assertNull(vm.extras.value.edit)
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

    private fun show(t: String, me: Me = ToursFixtures.receptionist(), role: ActingRole = ActingRole.receptionist, lang: Lang = Lang.he) {
        serve(t)
        val vm = vm(me, role)
        rule.setOmni(lang) { TourDetailScreen(vm) }
        rule.waitUntil(5_000) { exists("tour-detail-time") || exists("tour-gone") }
    }

    @Test fun `a tour with an off giver shows the warning with the giver's name, and an ordinary one does not`() {
        show(tour(providerAccessOff = true))
        rule.onNodeWithTag("tour-provider-off").assertTextEquals(hebrew(K.TOURS_GIVER_ACCESS_OFF, "name" to "Dana R"))
    }

    @Test fun `no giver warning when the giver is on`() {
        show(tour())
        assertFalse(exists("tour-provider-off"))
    }

    @Test fun `the buttons follow allowed_actions, and there is no call button`() {
        show(tour(actions = listOf("cancel")))
        assertTrue(exists("tour-cancel-open"))
        for (tag in listOf("tour-edit-open", "tour-whatsapp-he", "tour-whatsapp-en", "tour-attended", "tour-joined", "tour-call")) {
            assertFalse(tag, exists(tag))
        }
    }

    @Test fun `a full set of actions shows everything but a call`() {
        show(tour())
        for (tag in listOf("tour-edit-open", "tour-cancel-open", "tour-whatsapp-he", "tour-whatsapp-en", "tour-attended", "tour-joined")) {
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
        assertTrue("an erased guest with move allowed still has the pencil", exists("tour-edit-open"))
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

    @Test fun `the switches are disabled while a mark is being sent`() {
        show(tour(attended = null))
        fake.on("POST", "$path/marks", Answer.ok(tour(attended = true, version = 2)))
        fake.on("GET", path, Answer.ok(tour(attended = true, version = 2)))
        val hold = fake.hold("POST", "$path/marks", once = true)
        rule.onNodeWithTag("tour-attended").performScrollTo().performClick()
        rule.waitUntil(5_000) { hold.isReached }
        rule.onNodeWithTag("tour-attended").assertIsNotEnabled()
        rule.onNodeWithTag("tour-joined").assertIsNotEnabled()
        hold.release()
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("tour-attended") and isOn()).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("tour-attended").assertIsEnabled()
        rule.onNodeWithTag("tour-joined").assertIsEnabled()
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

    // ---- the pencil and the edit window on screen

    @Test fun `the pencil sits opposite the title and opens the edit window`() {
        show(tour())
        val title = rule.onNodeWithTag("tour-title").getBoundsInRoot()
        val pencil = rule.onNodeWithTag("tour-edit-open").getBoundsInRoot()
        assertTrue("in Hebrew the pencil is at the left end of the title row", pencil.left + pencil.right < title.left + title.right)
        rule.onNodeWithTag("tour-edit-open").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("tour-edit-dialog") }
        assertTrue(exists("tour-edit-name"))
        assertTrue(exists("tour-edit-phone"))
        assertTrue(exists("tour-edit-range"))
        assertTrue(exists("tour-edit-confirm"))
        assertEquals("FloppyDiskOutline", rule.onNode(androidx.compose.ui.test.hasTestTag("button-icon") and androidx.compose.ui.test.hasAnyAncestor(androidx.compose.ui.test.hasTestTag("tour-edit-confirm")), useUnmergedTree = true)
            .fetchSemanticsNode().config[dev.omni.pilot.ui.glass.TitleIconName])
    }

    @Test fun `in English the pencil is at the right end of the title row`() {
        show(tour(), lang = Lang.en)
        val title = rule.onNodeWithTag("tour-title").getBoundsInRoot()
        val pencil = rule.onNodeWithTag("tour-edit-open").getBoundsInRoot()
        assertTrue(pencil.left + pencil.right > title.left + title.right)
    }

    @Test fun `the move and correct buttons are gone`() {
        show(tour())
        for (tag in listOf("tour-move-open", "tour-correct-open")) assertFalse(tag, exists(tag))
    }

    @Test fun `no pencil when neither move nor edit_guest is allowed`() {
        show(tour(actions = listOf("cancel", "mark", "prepared_whatsapp")))
        assertFalse(exists("tour-edit-open"))
    }

    @Test fun `an erased guest with move allowed - the pencil opens a window with only the time`() {
        show(tour(guest = null))
        rule.onNodeWithTag("tour-edit-open").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("tour-edit-dialog") }
        assertTrue(exists("tour-edit-range"))
        assertFalse(exists("tour-edit-name"))
        assertFalse(exists("tour-edit-phone"))
    }

    @Test fun `edit_guest without move - only the name and phone`() {
        show(tour(actions = listOf("edit_guest")))
        rule.onNodeWithTag("tour-edit-open").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("tour-edit-dialog") }
        assertTrue(exists("tour-edit-name"))
        assertTrue(exists("tour-edit-phone"))
        assertFalse(exists("tour-edit-range"))
    }

    @Test fun `a partial save on screen says the new time was saved, with the error`() {
        show(tour(version = 3))
        fake.on("POST", "$path/move", Answer.ok(tour(startsAt = MOVED, endsAt = MOVED_END, version = 4)))
        fake.on("POST", "$path/guest", Answer.problem(422, "VALIDATION_FAILED"))
        rule.onNodeWithTag("tour-edit-open").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("tour-edit-dialog") }
        rule.onNodeWithTag("tour-edit-later").performScrollTo().performClick()
        rule.onNodeWithTag("tour-edit-name").performScrollTo().performTextInput("a")
        rule.onNodeWithTag("tour-edit-confirm").performScrollTo().performClick()
        // The note and the error are one recomposition apart on a slow runner: wait for both.
        rule.waitUntil(5_000) { exists("tour-edit-saved") && exists("tour-edit-error") }
        rule.onNodeWithTag("tour-edit-saved").assertTextContains("השעה החדשה נשמרה.", substring = true)
        assertTrue(exists("tour-edit-dialog"))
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

    @Test fun `the edit window stars the guest name and phone, and an empty name shows the details-required line`() {
        show(tour())
        rule.onNodeWithTag("tour-edit-open").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("tour-edit-dialog") }
        rule.onNodeWithTag("tour-edit-name", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("tour-edit-phone", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("tour-edit-name").performTextReplacement("")
        rule.onNodeWithTag("tour-edit-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { rule.onAllNodesWithText(hebrew(K.DETAILS_REQUIRED), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        assertTrue(rule.onAllNodesWithText(hebrew(K.COMMON_REASON_REQUIRED), useUnmergedTree = true).fetchSemanticsNodes().isEmpty())
    }

    @Test fun `the cancel window has a starred reason heading above the three choices, and the note is not starred`() {
        show(tour())
        rule.onNodeWithTag("tour-cancel-open").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("tour-cancel-dialog") }
        rule.onNodeWithTag("tour-reason-label", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("tour-reason-guest_cancelled", useUnmergedTree = true).assertNotStarred()
        // With no reason chosen, Confirm shows the missing-reason line below the choices, not above the heading.
        rule.onNodeWithTag("tour-cancel-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("tour-reason-missing") }
        val labelTop = rule.onNodeWithTag("tour-reason-label").fetchSemanticsNode().boundsInRoot.top
        val choiceBottom = rule.onNodeWithTag("tour-reason-other").fetchSemanticsNode().boundsInRoot.bottom
        val missingTop = rule.onNodeWithTag("tour-reason-missing").fetchSemanticsNode().boundsInRoot.top
        assertTrue(missingTop > labelTop)
        assertTrue(missingTop >= choiceBottom)
        rule.onNodeWithTag("tour-reason-other").performClick()
        rule.waitUntil(5_000) { exists("tour-cancel-note") }
        rule.onNodeWithTag("tour-cancel-note", useUnmergedTree = true).assertNotStarred()
    }
}
