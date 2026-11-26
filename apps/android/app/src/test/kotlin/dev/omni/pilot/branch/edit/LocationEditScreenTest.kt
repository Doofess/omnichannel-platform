package dev.omni.pilot.branch.edit

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import androidx.activity.OnBackPressedCallback
import androidx.activity.OnBackPressedDispatcher
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.down
import androidx.compose.ui.test.moveBy
import androidx.compose.ui.test.up
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.google.android.gms.maps.model.LatLng
import dev.omni.pilot.api.model.BranchInfoLocation
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.branch.edit.BranchEditFixtures.LOCATION
import dev.omni.pilot.branch.edit.BranchEditFixtures.READ
import dev.omni.pilot.branch.edit.BranchEditFixtures.answer
import dev.omni.pilot.branch.edit.BranchEditFixtures.info
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.assertPinnedShown
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import java.util.concurrent.CopyOnWriteArrayList
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class LocationEditScreenTest {
    @get:Rule val rule = createComposeRule()
    private lateinit var h: EditHarness
    private lateinit var kit: BranchKit
    private var done = 0
    private var back = 0
    private val opened = CopyOnWriteArrayList<String>()
    private var linkResult = true
    private val links = ExternalLinks { url -> opened += url; linkResult }
    private val stored = BranchInfoLocation(32.0853, 34.7818, "cid:77")

    /** What the fake map slot was last given, and how often it was composed. */
    private var slotPin: LatLng? = null
    private var slotComposed = 0

    @Before fun start() {
        h = EditHarness()
        kit = BranchKit(h)
    }

    @After fun stop() { h.close() }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun count(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().size

    private fun show(
        json: dev.omni.pilot.api.model.BranchInfo = info(),
        mapAvailable: Boolean = false,
        lang: Lang = Lang.he,
        mapHeight: Int = 120,
    ): LocationEditModel {
        h.fake.on("GET", READ, answer(json))
        val model = kit.locationModel()
        rule.setOmni(lang) {
            LocationEditScreen(
                model,
                links,
                mapAvailable,
                map = { pin, onMove ->
                    slotPin = pin
                    slotComposed++
                    // A stand-in for the Google map: a tap on it moves the pin to a fixed place.
                    Box(Modifier.fillMaxWidth().height(mapHeight.dp).testTag("fake-map").clickable { onMove(32.07, 34.79) }) { Text("map") }
                },
                onDone = { done++ },
            )
        }
        rule.waitUntil(5_000) { exists("location-save") }
        return model
    }

    // Without a map -------------------------------------------------------------------------------------------------

    @Test fun `without the map there is no map slot, and paste and coordinates work fully`() {
        h.fake.on("PUT", LOCATION, answer(info(version = 2)))
        val model = show(mapAvailable = false)
        assertFalse(exists("location-map"))
        assertFalse(exists("fake-map"))
        assertEquals(0, slotComposed)
        assertEquals(0, count(hebrew("branch.location.dragHint")))
        rule.onNodeWithTag("location-save").assertIsNotEnabled()

        rule.onNodeWithTag("location-paste").performScrollTo().performTextInput("32.0718, 34.7867")
        rule.onNodeWithTag("location-lat").assertTextContains("32.0718")
        rule.onNodeWithTag("location-lng").assertTextContains("34.7867")
        rule.onNodeWithTag("location-save").assertIsEnabled()

        rule.onNodeWithTag("location-lat").performScrollTo().performTextReplacement("32.1")
        rule.onNodeWithTag("location-lng").performScrollTo().performTextReplacement("34.8")
        rule.onNodeWithTag("location-save").performClick()
        rule.waitUntil(5_000) { done == 1 }
        val sent = EditFixtures.body(h.fake.requestsTo("PUT", LOCATION).single())
        assertEquals("""{"lat":32.1,"lng":34.8}""", sent["location"].toString())
        assertTrue(model.state.value.done)
    }

    @Test fun `a short link and an unreadable text show their messages under the paste field`() {
        show()
        rule.onNodeWithTag("location-paste").performScrollTo().performTextInput("https://maps.app.goo.gl/abc")
        rule.waitForIdle()
        assertEquals(1, count(hebrew("branch.location.shortLink")))
        rule.onNodeWithTag("location-paste").performTextReplacement("random text")
        rule.waitForIdle()
        assertEquals(0, count(hebrew("branch.location.shortLink")))
        assertEquals(1, count(hebrew("branch.location.unrecognised")))
        rule.onNodeWithTag("location-save").assertIsNotEnabled()
    }

    @Test fun `the coordinate fields and the pasted link are left to right in Hebrew`() {
        show()
        for (tag in listOf("location-lat", "location-lng", "location-paste")) {
            assertEquals(tag, LayoutDirection.Ltr, rule.onNodeWithTag(tag).fetchSemanticsNode().layoutInfo.layoutDirection)
        }
    }

    // With a map ----------------------------------------------------------------------------------------------------

    @Test fun `with the map available the slot gets the saved pin and a move updates the fields`() {
        show(info(location = stored), mapAvailable = true)
        assertTrue(exists("fake-map"))
        assertEquals(LatLng(32.0853, 34.7818), slotPin)
        assertEquals(1, count(hebrew("branch.location.dragHint")))
        rule.onNodeWithTag("fake-map").performScrollTo().performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("location-lat").assertTextContains("32.07")
        rule.onNodeWithTag("location-lng").assertTextContains("34.79")
        assertEquals(LatLng(32.07, 34.79), slotPin)
    }

    @Test fun `with no saved pin the slot gets no pin and a move places one`() {
        val model = show(mapAvailable = true)
        assertEquals(null, slotPin)
        rule.onNodeWithTag("fake-map").performScrollTo().performClick()
        rule.waitForIdle()
        assertEquals(LatLng(32.07, 34.79), slotPin)
        assertEquals(Pin(32.07, 34.79), model.state.value.pin())
        rule.onNodeWithTag("location-save").assertIsEnabled()
    }

    @Test fun `a vertical drag on the map moves the map and not the page, and the page scrolls again after the touch`() {
        // A map taller than the screen makes the page scrollable, so a drag that reaches the page would move it.
        show(mapAvailable = true, mapHeight = 900)
        val top = { rule.onNodeWithTag("location-map-hint").getUnclippedBoundsInRoot().top }
        val before = top()
        rule.onNodeWithTag("fake-map").performTouchInput {
            down(center)
            moveBy(Offset(0f, -300f))
            moveBy(Offset(0f, -300f))
            up()
        }
        rule.waitForIdle()
        assertEquals(before, top())
        // Off the map the page still scrolls.
        rule.onNodeWithTag("location-paste").performScrollTo()
        rule.waitForIdle()
        assertTrue(top() < before)
    }

    @Test fun `a move on the map clears the place the pin was saved with`() {
        h.fake.on("PUT", LOCATION, answer(info(version = 2)))
        show(info(location = stored), mapAvailable = true)
        rule.onNodeWithTag("fake-map").performScrollTo().performClick()
        rule.onNodeWithTag("location-save").performClick()
        rule.waitUntil(5_000) { done == 1 }
        assertFalse(h.fake.requestsTo("PUT", LOCATION).single().body.contains("google_place_id"))
    }

    // Check in Maps -------------------------------------------------------------------------------------------------

    @Test fun `Check in Maps opens the place by its CID through the external links`() {
        show(info(location = stored))
        rule.onNodeWithTag("location-check").performScrollTo().performClick()
        assertEquals(listOf("https://maps.google.com/?cid=77"), opened.toList())
    }

    @Test fun `Check in Maps shows the note when nothing can open it`() {
        dev.omni.pilot.ui.Feedback.clear()
        linkResult = false
        show(info(location = stored))
        rule.onNodeWithTag("location-check").performScrollTo().performClick()
        assertEquals(dev.omni.pilot.strings.K.COMMON_LINK_UNAVAILABLE, dev.omni.pilot.ui.Feedback.message.value)
        dev.omni.pilot.ui.Feedback.clear()
    }

    @Test fun `Check in Maps opens the typed pin once the place is cleared, and is off with no pin`() {
        show()
        rule.onNodeWithTag("location-check").performScrollTo().assertIsNotEnabled()
        rule.onNodeWithTag("location-lat").performScrollTo().performTextInput("32.1")
        rule.onNodeWithTag("location-check").performScrollTo().assertIsNotEnabled()
        rule.onNodeWithTag("location-lng").performScrollTo().performTextInput("34.8")
        rule.onNodeWithTag("location-check").performScrollTo().assertIsEnabled().performClick()
        assertEquals(listOf("https://www.google.com/maps/search/?api=1&query=32.1,34.8"), opened.toList())
    }

    // Removing the pin ----------------------------------------------------------------------------------------------

    @Test fun `Remove pin is offered only when a pin is saved, and asks first`() {
        show()
        assertFalse(exists("location-remove"))
    }

    @Test fun `removing asks for a confirmation, Cancel sends nothing and the confirmation removes the pin`() {
        h.fake.on("PUT", LOCATION, answer(info(version = 2)))
        show(info(location = stored))
        rule.onNodeWithTag("location-remove").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("location-remove-dialog") }
        assertEquals(1, count(hebrew("branch.location.removeConfirm")))
        rule.onNodeWithTag("location-remove-cancel").performClick()
        rule.waitUntil(5_000) { !exists("location-remove-dialog") }
        assertTrue(h.fake.requestsTo("PUT", LOCATION).isEmpty())

        rule.onNodeWithTag("location-remove").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("location-remove-confirm") }
        rule.onNodeWithTag("location-remove-confirm").performClick()
        rule.waitUntil(5_000) { done == 1 }
        assertTrue(h.fake.requestsTo("PUT", LOCATION).single().body.contains("\"location\":null"))
    }

    @Test fun `while the remove is out the window cannot be dismissed, and a refusal shows inside it`() {
        var dispatcher: OnBackPressedDispatcher? = null
        val hold = h.fake.hold("PUT", LOCATION)
        h.fake.on("PUT", LOCATION, Answer.problem(500, "INTERNAL"))
        h.fake.on("GET", READ, answer(info(location = stored)))
        val model = kit.locationModel()
        rule.setOmni(Lang.he) {
            dispatcher = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
            LocationEditScreen(model, links, false, map = { _, _ -> }, onDone = { done++ })
        }
        rule.waitUntil(5_000) { exists("location-remove") }
        rule.onNodeWithTag("location-remove").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("location-remove-confirm") }
        rule.onNodeWithTag("location-remove-confirm").performClick()
        rule.waitUntil(5_000) { hold.isReached && model.state.value.busy }
        rule.waitForIdle()
        rule.runOnUiThread { dispatcher!!.onBackPressed() }
        rule.waitForIdle()
        assertTrue("the window stays while the write is out", exists("location-remove-dialog"))
        hold.release()
        rule.waitUntil(5_000) { !model.state.value.busy }
        rule.waitForIdle()
        assertTrue(exists("location-remove-dialog"))
        assertTrue("the refusal shows inside the window", exists("location-remove-error"))
        assertEquals(0, done)
    }

    // Leaving -------------------------------------------------------------------------------------------------------

    @Test fun `while a Save is out Back is off and the system back is swallowed, and both work again after it fails`() {
        var dispatcher: OnBackPressedDispatcher? = null
        var popped = 0
        val hold = h.fake.hold("PUT", LOCATION)
        h.fake.on("PUT", LOCATION, Answer.problem(500, "INTERNAL"))
        h.fake.on("GET", READ, answer(info()))
        val model = kit.locationModel()
        rule.setOmni(Lang.he) {
            dispatcher = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
            androidx.compose.runtime.DisposableEffect(Unit) {
                val pop = object : OnBackPressedCallback(true) {
                    override fun handleOnBackPressed() { popped++ }
                }
                dispatcher!!.addCallback(pop)
                onDispose { pop.remove() }
            }
            LocationEditScreen(model, links, false, map = { _, _ -> }, onDone = { done++ })
        }
        rule.waitUntil(5_000) { exists("location-save") }
        rule.onNodeWithTag("location-lat").performScrollTo().performTextInput("32.1")
        rule.onNodeWithTag("location-lng").performScrollTo().performTextInput("34.8")
        rule.onNodeWithTag("location-save").performClick()
        rule.waitUntil(5_000) { hold.isReached && model.state.value.busy }
        rule.waitForIdle()
        rule.onNodeWithTag("location-back").assertDoesNotExist()
        rule.runOnUiThread { dispatcher!!.onBackPressed() }
        assertEquals("the system back is swallowed while the write is out", 0, popped)
        hold.release()
        rule.waitUntil(5_000) { !model.state.value.busy }
        rule.waitForIdle()
        rule.onNodeWithTag("location-back").assertDoesNotExist()
        rule.runOnUiThread { dispatcher!!.onBackPressed() }
        assertEquals("the system back works again", 1, popped)
        assertEquals(0, done)
    }

    @Test fun `a branch that cannot be read shows the error with Retry`() {
        h.fake.on("GET", READ, Answer.NetworkFailure, answer(info(location = stored)))
        val model = kit.locationModel()
        rule.setOmni(Lang.he) {
            LocationEditScreen(model, links, false, map = { _, _ -> }, onDone = { done++ })
        }
        rule.waitUntil(5_000) { exists("location-error") }
        rule.onNodeWithTag("location-retry").performClick()
        rule.waitUntil(5_000) { exists("location-save") }
        rule.onNodeWithTag("location-lat").assertTextContains("32.0853")
    }

    @Test fun `the screen reads in English too`() {
        show(lang = Lang.en)
        assertEquals(1, count(dev.omni.pilot.testing.english("branchEdit.locationTitle")))
    }

    @Test fun `latitude and longitude are starred, the pasted link is not`() {
        show(mapAvailable = false)
        rule.onNodeWithTag("location-lat", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("location-lng", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("location-paste", useUnmergedTree = true).assertNotStarred()
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `Save on the location page is pinned and shown without scrolling, also while the map is touched`() {
        show(mapAvailable = true)
        rule.assertPinnedShown("location-save")
        rule.onNodeWithTag("fake-map").performTouchInput { down(center) }
        rule.assertPinnedShown("location-save")
        rule.onNodeWithTag("fake-map").performTouchInput { up() }
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `a failed Save from below a tall map brings the error banner into view`() {
        h.fake.on("PUT", LOCATION, Answer.problem(500, "INTERNAL"))
        show(mapAvailable = true, mapHeight = 500)
        rule.onNodeWithTag("fake-map").performClick()
        rule.onNodeWithTag("location-check").performScrollTo()
        rule.onNodeWithTag("location-save").performClick()
        rule.waitUntil(5_000) { exists("location-error") }
        rule.waitForIdle()
        rule.onNodeWithTag("location-error").assertIsDisplayed()
    }
}
