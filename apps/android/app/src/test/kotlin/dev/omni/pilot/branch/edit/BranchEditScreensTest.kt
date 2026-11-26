package dev.omni.pilot.branch.edit

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import androidx.activity.OnBackPressedCallback
import androidx.activity.OnBackPressedDispatcher
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.unit.LayoutDirection
import dev.omni.pilot.branch.edit.BranchEditFixtures.GALLERY
import dev.omni.pilot.branch.edit.BranchEditFixtures.INFO
import dev.omni.pilot.branch.edit.BranchEditFixtures.READ
import dev.omni.pilot.branch.edit.BranchEditFixtures.answer
import dev.omni.pilot.branch.edit.BranchEditFixtures.info
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.assertPinnedShown
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import okhttp3.OkHttpClient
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
class BranchEditScreensTest {
    @get:Rule val rule = createComposeRule()
    private lateinit var h: EditHarness
    private lateinit var kit: BranchKit
    private var done = 0
    private var back = 0

    @Before fun start() {
        h = EditHarness()
        kit = BranchKit(h)
    }

    @After fun stop() { h.close() }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun count(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().size
    private val images = RemoteImages(OkHttpClient())

    private val opened = mutableListOf<String>()

    private fun showInfo(
        json: dev.omni.pilot.api.model.BranchInfo = info(),
        lang: Lang = Lang.he,
        location: (() -> Unit)? = { opened += "location" },
    ): BranchInfoEditModel {
        h.fake.on("GET", READ, answer(json))
        val model = kit.infoModel()
        rule.setOmni(lang) { BranchInfoEditScreen(model, images, onDone = { done++ }, onOpenGallery = { opened += "gallery" }, onOpenLocation = location) }
        rule.waitUntil(5_000) { exists("branch-edit-save") }
        return model
    }

    private fun showGallery(json: dev.omni.pilot.api.model.BranchInfo = info(), lang: Lang = Lang.he): GalleryEditModel {
        h.fake.on("GET", READ, answer(json))
        val model = kit.galleryModel()
        rule.setOmni(lang) { GalleryEditScreen(model, images, onDone = { done++ }) }
        rule.waitUntil(5_000) { exists("gallery-save") }
        return model
    }

    @Test fun `pictures that stay broken make the gallery read the branch once, not in a loop`() {
        var n = 0
        h.fake.on("GET", READ) { _ -> n++; answer(info().copy(gallery = info().gallery.map { it.copy(url = "https://x.test/${it.media_id}?t=$n") })) }
        val model = kit.galleryModel()
        rule.setOmni(Lang.he) { GalleryEditScreen(model, images, onDone = { done++ }) }
        rule.waitUntil(5_000) { exists("gallery-save") }
        rule.waitUntil(10_000) { h.fake.requestsTo("GET", READ).size >= 2 }
        Thread.sleep(1_500)
        rule.waitForIdle()
        assertEquals("the pictures' reread is throttled to one", 2, h.fake.requestsTo("GET", READ).size)
    }

    // The branch information ----------------------------------------------------------------------------------------

    @Test fun `the phone fields and the English address are left to right in Hebrew, the Hebrew address follows the screen`() {
        showInfo()
        for (tag in listOf("branch-edit-whatsapp", "branch-edit-service", "branch-edit-address-en")) {
            assertEquals(tag, LayoutDirection.Ltr, rule.onNodeWithTag(tag).fetchSemanticsNode().layoutInfo.layoutDirection)
        }
        assertEquals(LayoutDirection.Rtl, rule.onNodeWithTag("branch-edit-address-he").fetchSemanticsNode().layoutInfo.layoutDirection)
    }

    @Test fun `the editor has the WhatsApp field then the customer-service field and no reception field (D411)`() {
        showInfo()
        assertTrue(exists("branch-edit-whatsapp"))
        assertTrue(exists("branch-edit-service"))
        assertFalse(exists("branch-edit-reception"))
        val whatsapp = rule.onNodeWithTag("branch-edit-whatsapp").fetchSemanticsNode().positionInRoot.y
        val service = rule.onNodeWithTag("branch-edit-service").fetchSemanticsNode().positionInRoot.y
        assertTrue("WhatsApp is above customer service", whatsapp < service)
    }

    @Test fun `the background has the choose, take and remove buttons and Save waits for a change`() {
        showInfo()
        assertTrue(exists("branch-edit-background"))
        assertEquals(1, count(hebrew("media.pick")))
        assertEquals(1, count(hebrew("media.takePhoto")))
        assertEquals(1, count(hebrew("media.remove")))
        rule.onNodeWithTag("branch-edit-save").assertIsNotEnabled()
        rule.onNodeWithTag("branch-edit-address-en").performScrollTo().performTextInput(" B")
        rule.onNodeWithTag("branch-edit-save").assertIsEnabled()
    }

    @Test fun `an unreadable WhatsApp number shows the phone message under its field and nothing is sent`() {
        val model = showInfo()
        rule.onNodeWithTag("branch-edit-whatsapp").performScrollTo().performTextReplacement("12")
        rule.onNodeWithTag("branch-edit-save").performClick()
        rule.waitUntil(5_000) { count(hebrew("branchEdit.phoneInvalid")) == 1 }
        assertTrue(h.fake.requestsTo("PUT", INFO).isEmpty())
        assertEquals(setOf(BranchPhone.Whatsapp), model.state.value.invalidPhones)
    }

    @Test fun `media_complete false locks the background with the unavailable note and text still saves`() {
        showInfo(info(mediaComplete = false))
        assertEquals(1, count(hebrew("branch.mediaUnavailable")))
        assertEquals(0, count(hebrew("media.pick")))
        assertEquals(0, count(hebrew("media.takePhoto")))
        rule.onNodeWithTag("branch-edit-address-en").performScrollTo().performTextInput(" B")
        rule.onNodeWithTag("branch-edit-save").assertIsEnabled()
    }

    @Test fun `while a Save is out Back is off and the system back is swallowed, and both work again after it fails`() {
        var dispatcher: OnBackPressedDispatcher? = null
        var popped = 0
        val hold = h.fake.hold("PUT", INFO)
        h.fake.on("PUT", INFO, Answer.problem(500, "INTERNAL"))
        h.fake.on("GET", READ, answer(info()))
        val model = kit.infoModel()
        rule.setOmni(Lang.he) {
            dispatcher = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
            // What the navigation host does with a system back; the screen's own callback is added after it and wins while it is enabled.
            androidx.compose.runtime.DisposableEffect(Unit) {
                val pop = object : OnBackPressedCallback(true) {
                    override fun handleOnBackPressed() { popped++ }
                }
                dispatcher!!.addCallback(pop)
                onDispose { pop.remove() }
            }
            BranchInfoEditScreen(model, images, onDone = { done++ }, onOpenGallery = {}, onOpenLocation = {})
        }
        rule.waitUntil(5_000) { exists("branch-edit-save") }
        rule.onNodeWithTag("branch-edit-address-en").performScrollTo().performTextInput(" B")
        rule.onNodeWithTag("branch-edit-save").performClick()
        rule.waitUntil(5_000) { hold.isReached && model.state.value.busy }
        rule.waitForIdle()
        rule.onNodeWithTag("branch-edit-back").assertDoesNotExist()
        rule.runOnUiThread { dispatcher!!.onBackPressed() }
        assertEquals("the system back is swallowed while the write is out", 0, popped)
        hold.release()
        rule.waitUntil(5_000) { !model.state.value.busy }
        rule.waitForIdle()
        rule.onNodeWithTag("branch-edit-back").assertDoesNotExist()
        rule.runOnUiThread { dispatcher!!.onBackPressed() }
        assertEquals("the system back works again", 1, popped)
        assertEquals(0, done)
    }

    @Test fun `the edit screen has the gallery and location buttons beside the form, Save is pinned, and each calls its callback`() {
        showInfo()
        assertTrue(exists("branch-edit-open-gallery"))
        assertTrue(exists("branch-edit-open-location"))
        assertEquals(1, count(hebrew("branchEdit.gallery")))
        assertEquals(1, count(hebrew("branchEdit.openLocation")))
        rule.assertPinnedShown("branch-edit-save")
        rule.onNodeWithTag("branch-edit-open-gallery").performScrollTo().performClick()
        rule.onNodeWithTag("branch-edit-open-location").performScrollTo().performClick()
        assertEquals(listOf("gallery", "location"), opened)
    }

    @Test fun `without a location callback the location button is absent`() {
        showInfo(location = null)
        assertTrue(exists("branch-edit-open-gallery"))
        assertFalse(exists("branch-edit-open-location"))
    }

    @Test fun `both open buttons are off while a Save is out`() {
        val hold = h.fake.hold("PUT", INFO)
        h.fake.on("PUT", INFO, Answer.problem(500, "INTERNAL"))
        val model = showInfo()
        rule.onNodeWithTag("branch-edit-address-en").performScrollTo().performTextInput(" B")
        rule.onNodeWithTag("branch-edit-save").performClick()
        rule.waitUntil(5_000) { hold.isReached && model.state.value.busy }
        rule.waitForIdle()
        rule.onNodeWithTag("branch-edit-open-gallery").performScrollTo().assertIsNotEnabled()
        rule.onNodeWithTag("branch-edit-open-location").performScrollTo().assertIsNotEnabled()
        hold.release()
        rule.waitUntil(5_000) { !model.state.value.busy }
        rule.waitForIdle()
        rule.onNodeWithTag("branch-edit-open-gallery").performScrollTo().assertIsEnabled()
    }

    @Test fun `a saved branch calls onDone once`() {
        h.fake.on("PUT", INFO, answer(info(version = 2)))
        val model = showInfo()
        rule.onNodeWithTag("branch-edit-address-en").performScrollTo().performTextInput(" B")
        rule.onNodeWithTag("branch-edit-save").performClick()
        rule.waitUntil(5_000) { done == 1 }
        assertTrue(model.state.value.done)
    }

    @Test fun `a branch that cannot be read shows the error with Retry`() {
        h.fake.on("GET", READ, Answer.NetworkFailure, answer(info()))
        val model = kit.infoModel()
        rule.setOmni(Lang.he) { BranchInfoEditScreen(model, images, onDone = {}, onOpenGallery = {}, onOpenLocation = null) }
        rule.waitUntil(5_000) { exists("branch-edit-retry") }
        rule.onNodeWithTag("branch-edit-retry").performClick()
        rule.waitUntil(5_000) { exists("branch-edit-save") }
    }

    // The gallery ---------------------------------------------------------------------------------------------------

    private fun order(m: GalleryEditModel) = m.state.value.items.map { it.key }

    @Test fun `in Hebrew earlier and later act on list order, not on screen direction`() {
        val m = showGallery(info(gallery = listOf("e1", "e2", "e3")))
        rule.onNodeWithTag("gallery-earlier-e3").performScrollTo().performClick()
        rule.waitUntil(5_000) { order(m) == listOf("e1", "e3", "e2") }
        rule.onNodeWithTag("gallery-later-e1").performScrollTo().performClick()
        rule.waitUntil(5_000) { order(m) == listOf("e3", "e1", "e2") }
        rule.onNodeWithTag("gallery-earlier-e3").assertIsNotEnabled()
        rule.onNodeWithTag("gallery-later-e2").assertIsNotEnabled()
    }

    @Test fun `Remove acts at once with no confirmation`() {
        val m = showGallery(info(gallery = listOf("e1", "e2")))
        rule.onNodeWithTag("gallery-remove-e1").performScrollTo().performClick()
        rule.waitUntil(5_000) { order(m) == listOf("e2") }
        assertFalse(exists("gallery-item-e1"))
        assertEquals("no dialog", 0, count(hebrew("common.cancel")))
    }

    @Test fun `with fewer than eight photos the add buttons show, at eight gallery full replaces them`() {
        showGallery(info(gallery = List(3) { "e$it" }))
        assertTrue(exists("gallery-add"))
        assertEquals(1, count(hebrew("media.pick")))
        assertFalse(exists("gallery-full"))
    }

    @Test fun `at eight photos gallery full shows and the add buttons are absent`() {
        showGallery(info(gallery = List(8) { "e$it" }))
        assertTrue(exists("gallery-full"))
        assertEquals(1, count(hebrew("gallery.full")))
        assertFalse(exists("gallery-add"))
        assertEquals(0, count(hebrew("media.pick")))
        assertEquals(0, count(hebrew("media.takePhoto")))
    }

    @Test fun `media_complete false locks the whole gallery editor with the unavailable note`() {
        showGallery(info(mediaComplete = false, gallery = listOf("e1", "e2")))
        assertEquals(1, count(hebrew("branch.mediaUnavailable")))
        assertFalse(exists("gallery-add"))
        rule.onNodeWithTag("gallery-earlier-e2").assertIsNotEnabled()
        rule.onNodeWithTag("gallery-later-e1").assertIsNotEnabled()
        rule.onNodeWithTag("gallery-remove-e1").assertIsNotEnabled()
        rule.onNodeWithTag("gallery-save").assertIsNotEnabled()
    }

    @Test fun `Save sends the list and calls onDone`() {
        h.fake.on("PUT", GALLERY, answer(info(version = 2, gallery = listOf("e2", "e1"))))
        val m = showGallery()
        rule.onNodeWithTag("gallery-later-e1").performScrollTo().performClick()
        rule.waitUntil(5_000) { order(m) == listOf("e2", "e1") }
        rule.onNodeWithTag("gallery-save").performClick()
        rule.waitUntil(5_000) { done == 1 }
        assertEquals(1, h.fake.requestsTo("PUT", GALLERY).size)
    }

    @Test fun `while the gallery Save is out Back is off and the system back is swallowed`() {
        var dispatcher: OnBackPressedDispatcher? = null
        var popped = 0
        val hold = h.fake.hold("PUT", GALLERY)
        h.fake.on("PUT", GALLERY, Answer.problem(500, "INTERNAL"))
        h.fake.on("GET", READ, answer(info()))
        val model = kit.galleryModel()
        rule.setOmni(Lang.he) {
            dispatcher = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
            androidx.compose.runtime.DisposableEffect(Unit) {
                val pop = object : OnBackPressedCallback(true) {
                    override fun handleOnBackPressed() { popped++ }
                }
                dispatcher!!.addCallback(pop)
                onDispose { pop.remove() }
            }
            GalleryEditScreen(model, images, onDone = { done++ })
        }
        rule.waitUntil(5_000) { exists("gallery-save") }
        rule.onNodeWithTag("gallery-later-e1").performScrollTo().performClick()
        rule.onNodeWithTag("gallery-save").performClick()
        rule.waitUntil(5_000) { hold.isReached && model.state.value.busy }
        rule.waitForIdle()
        rule.onNodeWithTag("gallery-edit-back").assertDoesNotExist()
        rule.runOnUiThread { dispatcher!!.onBackPressed() }
        assertEquals(0, popped)
        hold.release()
        rule.waitUntil(5_000) { !model.state.value.busy }
        rule.waitForIdle()
        rule.onNodeWithTag("gallery-edit-back").assertDoesNotExist()
        rule.runOnUiThread { dispatcher!!.onBackPressed() }
        assertEquals(1, popped)
    }

    @Test fun `both addresses and the WhatsApp number are starred, the customer-service number is not`() {
        showInfo()
        rule.onNodeWithTag("branch-edit-address-he", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("branch-edit-address-en", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("branch-edit-whatsapp", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("branch-edit-service", useUnmergedTree = true).assertNotStarred()
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `Save on the Edit branch page is pinned and shown without scrolling, at the top and at the end of the form`() {
        showInfo()
        rule.assertPinnedShown("branch-edit-save")
        // A filled button draws the outline form of its icon.
        val icon = rule.onNode(hasTestTag("button-icon") and hasAnyAncestor(hasTestTag("branch-edit-save")), useUnmergedTree = true)
            .fetchSemanticsNode().config[dev.omni.pilot.ui.glass.TitleIconName]
        assertEquals("FloppyDiskOutline", icon)
        rule.onNodeWithTag("branch-edit-open-location").performScrollTo()
        rule.assertPinnedShown("branch-edit-save")
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `the bar leaves the accessibility tree while cropping`() {
        val model = showInfo()
        model.picked(SLOT_BACKGROUND, h.gallery())
        rule.waitUntil(5_000) { exists("crop-screen") }
        assertFalse(exists("branch-edit-save"))
        assertFalse(rule.onAllNodes(hasTestTag("screen-pinned")).fetchSemanticsNodes().isNotEmpty())
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `Save in the gallery page is pinned and shown without scrolling`() {
        showGallery(info(gallery = List(6) { "e$it" }))
        rule.assertPinnedShown("gallery-save")
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `a failed Save from the end of the Edit branch form brings the error banner into view`() {
        h.fake.on("PUT", INFO, Answer.problem(500, "INTERNAL"))
        showInfo()
        rule.onNodeWithTag("branch-edit-address-he").performScrollTo().performTextInput(" x")
        rule.onNodeWithTag("branch-edit-open-location").performScrollTo()
        rule.onNodeWithTag("branch-edit-save").performClick()
        rule.waitUntil(5_000) { exists("branch-edit-error") }
        rule.waitForIdle()
        rule.onNodeWithTag("branch-edit-error").assertIsDisplayed()
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `a failed Save from the end of the gallery brings the error banner into view`() {
        h.fake.on("PUT", GALLERY, Answer.problem(500, "INTERNAL"))
        showGallery(info(gallery = List(6) { "e$it" }))
        rule.onNodeWithTag("gallery-later-e4").performScrollTo().performClick()
        rule.onNodeWithTag("gallery-item-e5").performScrollTo()
        rule.onNodeWithTag("gallery-save").performClick()
        rule.waitUntil(5_000) { exists("gallery-edit-error") }
        rule.waitForIdle()
        rule.onNodeWithTag("gallery-edit-error").assertIsDisplayed()
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `a picture error from the end of the Edit branch form is brought into view`() {
        val model = showInfo()
        rule.onNodeWithTag("branch-edit-open-location").performScrollTo()
        model.noCamera()
        rule.waitUntil(5_000) { exists("branch-edit-error") }
        rule.waitForIdle()
        rule.onNodeWithTag("branch-edit-error").assertIsDisplayed()
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `a picture error from the end of the gallery is brought into view`() {
        val model = showGallery(info(gallery = List(6) { "e$it" }))
        rule.onNodeWithTag("gallery-item-e5").performScrollTo()
        model.noCamera()
        rule.waitUntil(5_000) { exists("gallery-edit-error") }
        rule.waitForIdle()
        rule.onNodeWithTag("gallery-edit-error").assertIsDisplayed()
    }

    @Config(sdk = [35], qualifiers = "w360dp-h400dp")
    @Test fun `a Save with a bad WhatsApp number from the end of the form scrolls to that field and focuses it`() {
        showInfo()
        rule.onNodeWithTag("branch-edit-whatsapp").performScrollTo().performTextReplacement("12")
        rule.onNodeWithTag("branch-edit-open-location").performScrollTo()
        rule.onNodeWithTag("branch-edit-whatsapp").assertIsNotDisplayed()
        rule.onNodeWithTag("branch-edit-save").performClick()
        rule.waitUntil(5_000) { count(hebrew("branchEdit.phoneInvalid")) == 1 }
        rule.waitForIdle()
        rule.onNodeWithTag("branch-edit-whatsapp").assertIsDisplayed().assertIsFocused()
        assertTrue(h.fake.requestsTo("PUT", INFO).isEmpty())
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `a second no-camera press on the Edit branch page brings the banner into view again`() {
        val model = showInfo()
        rule.onNodeWithTag("branch-edit-open-location").performScrollTo()
        model.noCamera()
        rule.waitUntil(5_000) { exists("branch-edit-error") }
        rule.waitForIdle()
        rule.onNodeWithTag("branch-edit-error").assertIsDisplayed()
        rule.onNodeWithTag("branch-edit-open-location").performScrollTo()
        rule.onNodeWithTag("branch-edit-error").assertIsNotDisplayed()
        model.noCamera()
        rule.waitForIdle()
        rule.onNodeWithTag("branch-edit-error").assertIsDisplayed()
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `a second no-camera press in the gallery brings the banner into view again`() {
        val model = showGallery(info(gallery = List(6) { "e$it" }))
        rule.onNodeWithTag("gallery-item-e5").performScrollTo()
        model.noCamera()
        rule.waitUntil(5_000) { exists("gallery-edit-error") }
        rule.waitForIdle()
        rule.onNodeWithTag("gallery-edit-error").assertIsDisplayed()
        rule.onNodeWithTag("gallery-item-e5").performScrollTo()
        rule.onNodeWithTag("gallery-edit-error").assertIsNotDisplayed()
        model.noCamera()
        rule.waitForIdle()
        rule.onNodeWithTag("gallery-edit-error").assertIsDisplayed()
    }
}
