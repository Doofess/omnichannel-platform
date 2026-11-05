package dev.omni.pilot.branch.edit

import dev.omni.pilot.api.model.BranchInfoLocation
import dev.omni.pilot.branch.edit.BranchEditFixtures.LOCATION
import dev.omni.pilot.branch.edit.BranchEditFixtures.READ
import dev.omni.pilot.branch.edit.BranchEditFixtures.answer
import dev.omni.pilot.branch.edit.BranchEditFixtures.info
import dev.omni.pilot.branch.edit.EditFixtures.body
import dev.omni.pilot.branch.edit.EditFixtures.waitFor
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
class LocationEditModelTest {
    private lateinit var h: EditHarness
    private lateinit var kit: BranchKit

    @Before fun start() {
        h = EditHarness()
        kit = BranchKit(h)
    }

    @After fun stop() { h.close() }

    private val put get() = h.fake.requestsTo("PUT", LOCATION)
    private val goldsLink =
        "https://www.google.com/maps/place/Gold+Gym+Landmark/@32.0707627,34.7749377,15z/data=!3m1!4b1!4m6!3m5!1s0x151d4b006353851b:0xa74ce7bc37f1352f!8m2!3d32.0707449!4d34.7852374"
    private val stored = BranchInfoLocation(32.0853, 34.7818, "cid:77")

    private fun location(o: JsonObject) = o["location"] as? JsonObject

    // Reading ------------------------------------------------------------------------------------------------------

    @Test fun `load starts the draft from the saved pin and its place`() {
        val m = kit.loadedLocation(info(location = stored))
        val s = m.state.value
        assertEquals("32.0853", s.lat)
        assertEquals("34.7818", s.lng)
        assertEquals("cid:77", s.placeRef)
        assertEquals(Pin(32.0853, 34.7818), s.pin())
    }

    @Test fun `with no saved pin the fields are empty and there is no pin`() {
        val m = kit.loadedLocation()
        assertEquals("", m.state.value.lat)
        assertNull(m.state.value.pin())
    }

    // The wire -----------------------------------------------------------------------------------------------------

    @Test fun `a pasted full link with a CID is sent with its place and the version`() {
        val m = kit.loadedLocation(info(version = 4))
        h.fake.on("PUT", LOCATION, answer(info(version = 5, location = BranchInfoLocation(32.0707449, 34.7852374, "cid:12055265098142397743"))))
        m.paste(goldsLink)
        assertEquals("32.070745", m.state.value.lat)
        assertEquals("34.785237", m.state.value.lng)
        assertNull(m.state.value.pasteError)
        m.saveAndWait()
        val sent = body(put.single())
        val loc = location(sent)!!
        assertEquals(JsonPrimitive(32.070745), loc["lat"])
        assertEquals(JsonPrimitive(34.785237), loc["lng"])
        assertEquals(JsonPrimitive("cid:12055265098142397743"), loc["google_place_id"])
        assertEquals(JsonPrimitive(4), sent["expected_version"])
        assertTrue(m.state.value.done)
        assertEquals(5, kit.saved.single().version)
        assertEquals("the answered branch is installed", 5, m.state.value.info!!.version)
    }

    @Test fun `typing a coordinate afterwards clears the place`() {
        val m = kit.loadedLocation()
        h.fake.on("PUT", LOCATION, answer(info(version = 2)))
        m.paste(goldsLink)
        assertNotNull(m.state.value.placeRef)
        m.typed("32.1", "34.8")
        assertNull(m.state.value.placeRef)
        m.saveAndWait()
        val loc = location(body(put.single()))!!
        assertEquals(JsonPrimitive(32.1), loc["lat"])
        assertFalse("no place key when there is no place", loc.containsKey("google_place_id"))
    }

    @Test fun `moving the pin on the map clears the place and the pasted text`() {
        val m = kit.loadedLocation()
        h.fake.on("PUT", LOCATION, answer(info(version = 2)))
        m.paste(goldsLink)
        m.moved(32.07, 34.79)
        val s = m.state.value
        assertNull(s.placeRef)
        assertEquals("", s.paste)
        assertEquals("32.07", s.lat)
        assertEquals("34.79", s.lng)
        m.saveAndWait()
        assertFalse(location(body(put.single()))!!.containsKey("google_place_id"))
    }

    @Test fun `a map move rounds to six places`() {
        val m = kit.loadedLocation()
        m.moved(32.07123456789, 34.79987654321)
        assertEquals(Pin(32.071235, 34.799877), m.state.value.pin())
    }

    @Test fun `save sends nothing with no pin, with half a pin or with a coordinate out of range`() {
        val m = kit.loadedLocation()
        m.saveAndWait()
        m.typed("32.1", "")
        m.saveAndWait()
        m.typed("91", "34")
        assertNull(m.state.value.pin())
        m.saveAndWait()
        m.typed("32", "x")
        m.saveAndWait()
        assertTrue(put.isEmpty())
        assertFalse(m.state.value.done)
    }

    @Test fun `removing the pin sends an explicit null location`() {
        val m = kit.loadedLocation(info(version = 3, location = stored))
        h.fake.on("PUT", LOCATION, answer(info(version = 4)))
        m.removeAndWait()
        val raw = put.single().body
        assertTrue(raw, raw.contains("\"location\":null"))
        assertEquals(JsonNull, body(put.single())["location"])
        assertEquals(JsonPrimitive(3), body(put.single())["expected_version"])
        assertTrue(m.state.value.done)
        assertNull(kit.saved.single().location)
    }

    // The paste ----------------------------------------------------------------------------------------------------

    @Test fun `a short link and an unreadable text show their messages`() {
        val m = kit.loadedLocation()
        m.paste("https://maps.app.goo.gl/abc")
        assertEquals(K.BRANCH_LOCATION_SHORT_LINK, m.state.value.pasteError)
        m.paste("random text")
        assertEquals(K.BRANCH_LOCATION_UNRECOGNISED, m.state.value.pasteError)
        m.paste("91, 10")
        assertEquals("a range failure reads as unrecognised, as on Windows", K.BRANCH_LOCATION_UNRECOGNISED, m.state.value.pasteError)
        m.paste("")
        assertNull(m.state.value.pasteError)
        m.paste("32.07, 34.79")
        assertNull(m.state.value.pasteError)
        assertEquals("32.07", m.state.value.lat)
    }

    @Test fun `a failed paste leaves the fields and clears the place`() {
        val m = kit.loadedLocation(info(location = stored))
        m.paste("random text")
        assertEquals("32.0853", m.state.value.lat)
        assertNull(m.state.value.placeRef)
    }

    // Retries and conflicts ----------------------------------------------------------------------------------------

    @Test fun `a retry after a lost answer reuses the idempotency key`() {
        val m = kit.loadedLocation()
        h.fake.on("PUT", LOCATION, Answer.NetworkFailure, answer(info(version = 2)))
        m.typed("32.1", "34.8")
        m.saveAndWait()
        assertFalse(m.state.value.done)
        m.saveAndWait()
        assertEquals(put[0].headers["idempotency-key"], put[1].headers["idempotency-key"])
        assertTrue(m.state.value.done)
    }

    @Test fun `a lost remove answer is retried with the same key`() {
        val m = kit.loadedLocation(info(location = stored))
        h.fake.on("PUT", LOCATION, Answer.NetworkFailure, answer(info(version = 2)))
        m.removeAndWait()
        assertTrue(m.state.value.removePending)
        m.removeAndWait()
        assertEquals(put[0].headers["idempotency-key"], put[1].headers["idempotency-key"])
        assertTrue(m.state.value.done)
        assertFalse(m.state.value.removePending)
    }

    @Test fun `a remove that meets a 5xx stays pending and goes again with the same key`() {
        val m = kit.loadedLocation(info(location = stored))
        h.fake.on("PUT", LOCATION, Answer.problem(503, "TEMPORARILY_UNAVAILABLE"), answer(info(version = 2)))
        m.removeAndWait()
        assertTrue(m.state.value.removePending)
        assertEquals("TEMPORARILY_UNAVAILABLE", m.state.value.error)
        m.removeAndWait()
        assertEquals(put[0].headers["idempotency-key"], put[1].headers["idempotency-key"])
        assertTrue(m.state.value.done)
        assertFalse(m.state.value.removePending)
    }

    @Test fun `VERSION_CONFLICT keeps the pin the user set, takes the new version and shows the conflict`() {
        val m = kit.loadedLocation(info(version = 2, location = stored))
        h.fake.on("PUT", LOCATION, Answer.problem(409, "VERSION_CONFLICT"), answer(info(version = 8)))
        h.fake.on("GET", READ, answer(info(version = 7, location = BranchInfoLocation(31.0, 35.0, null))))
        m.moved(32.07, 34.79)
        m.saveAndWait()
        waitFor(what = "the conflict read") { m.state.value.info?.version == 7 }
        val s = m.state.value
        assertEquals("VERSION_CONFLICT", s.error)
        assertEquals(Pin(32.07, 34.79), s.pin())
        assertFalse(s.done)
        m.saveAndWait()
        assertEquals(JsonPrimitive(7), body(put.last())["expected_version"])
        assertEquals(JsonPrimitive(32.07), location(body(put.last()))!!["lat"])
        assertTrue(m.state.value.done)
    }

    @Test fun `a reload under a pin the user set keeps the version it started from`() {
        val m = kit.loadedLocation(info(version = 3))
        h.fake.on("GET", READ, answer(info(version = 4, location = BranchInfoLocation(31.0, 35.0, null))))
        h.fake.on("PUT", LOCATION, Answer.problem(409, "VERSION_CONFLICT"), answer(info(version = 6)))
        m.moved(32.07, 34.79)
        runBlocking { m.load() }
        assertEquals(3, m.state.value.info!!.version)
        assertEquals("the user's pin stays", Pin(32.07, 34.79), m.state.value.pin())
        m.saveAndWait()
        assertEquals("the save meets the conflict", JsonPrimitive(3), body(put[0])["expected_version"])
        waitFor(what = "the conflict read") { m.state.value.info?.version == 4 }
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        m.saveAndWait()
        assertEquals(JsonPrimitive(4), body(put.last())["expected_version"])
    }

    @Test fun `a reload under typed text and under a pasted link keeps the version too`() {
        val m = kit.loadedLocation(info(version = 3, location = stored))
        h.fake.on("GET", READ, answer(info(version = 4, location = stored)))
        m.typed("32.1", "34.8")
        runBlocking { m.load() }
        assertEquals(3, m.state.value.info!!.version)
        val n = kit.loadedLocation(info(version = 3))
        n.paste(goldsLink)
        runBlocking { n.load() }
        assertEquals(3, n.state.value.info!!.version)
    }

    @Test fun `a reload judges a change against the data the draft was based on, not the newer one`() {
        val m = kit.loadedLocation(info(version = 3, location = stored))
        // Someone else saved exactly what the draft shows: relative to the old data it is still the user's change.
        h.fake.on("GET", READ, answer(info(version = 4, location = BranchInfoLocation(32.1, 34.8, null))))
        m.typed("32.1", "34.8")
        runBlocking { m.load() }
        assertEquals(3, m.state.value.info!!.version)
    }

    @Test fun `a reload with no change takes the newer pin and version`() {
        val m = kit.loadedLocation(info(version = 3, location = stored))
        h.fake.on("GET", READ, answer(info(version = 4, location = BranchInfoLocation(31.0, 35.0, null))))
        runBlocking { m.load() }
        assertEquals(4, m.state.value.info!!.version)
        assertEquals(Pin(31.0, 35.0), m.state.value.pin())
        assertNull(m.state.value.placeRef)
    }

    @Test fun `a reload while a remove is pending keeps the version`() {
        val m = kit.loadedLocation(info(version = 3, location = stored))
        h.fake.on("PUT", LOCATION, Answer.NetworkFailure)
        h.fake.on("GET", READ, answer(info(version = 4, location = stored)))
        m.removeAndWait()
        assertTrue(m.state.value.removePending)
        runBlocking { m.load() }
        assertEquals(3, m.state.value.info!!.version)
    }

    @Test fun `a refused remove is not pending any more`() {
        val m = kit.loadedLocation(info(version = 3, location = stored))
        h.fake.on("PUT", LOCATION, Answer.problem(403, "FORBIDDEN"))
        m.removeAndWait()
        assertFalse(m.state.value.removePending)
        assertEquals("FORBIDDEN", m.state.value.error)
    }

    @Test fun `an answer that is not a conflict shows its error and keeps the draft`() {
        val m = kit.loadedLocation()
        h.fake.on("PUT", LOCATION, Answer.problem(422, "INVALID_REQUEST"))
        m.moved(32.07, 34.79)
        m.saveAndWait()
        assertEquals("INVALID_REQUEST", m.state.value.error)
        assertEquals(Pin(32.07, 34.79), m.state.value.pin())
        assertTrue(kit.saved.isEmpty())
    }

    @Test fun `a failed first load shows the error and a second load recovers`() {
        h.fake.on("GET", READ, Answer.NetworkFailure)
        val m = kit.locationModel()
        runBlocking { m.load() }
        assertNotNull(m.state.value.error)
        assertNull(m.state.value.info)
        h.fake.on("GET", READ, answer(info(location = stored)))
        runBlocking { m.load() }
        assertNull(m.state.value.error)
        assertEquals(Pin(32.0853, 34.7818), m.state.value.pin())
    }

    @Test fun `save does nothing before the branch is read`() {
        val m = kit.locationModel()
        m.typed("32.1", "34.8")
        m.saveAndWait()
        assertTrue(put.isEmpty())
    }

    // Android's regex engine (ICU) gives `\d` every Unicode decimal digit, which `toDouble()` refuses; see MapsLinkTest.
    @Test fun `the coordinate field takes ASCII digits only, also under Android's Unicode digit class`() {
        val android = Pattern.compile(NUMBER_TEXT.pattern, Pattern.UNICODE_CHARACTER_CLASS)
        assertTrue(android.matcher("+32.5").matches())
        assertFalse(android.matcher("\u0663\u0662.\u0665").matches())
    }

    @Test fun `Arabic-Indic digits typed in the fields give no pin`() {
        val m = kit.loadedLocation()
        m.typed("\u0663\u0662.\u0665", "\u0663\u0664")
        assertNull(m.state.value.pin())
    }
}
