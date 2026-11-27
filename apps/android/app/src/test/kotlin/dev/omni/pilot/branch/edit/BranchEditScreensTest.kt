package dev.omni.pilot.branch.edit

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import androidx.activity.OnBackPressedCallback
import androidx.activity.OnBackPressedDispatcher
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.app.ActivityOptionsCompat
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.unit.dp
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
import dev.omni.pilot.testing.editableText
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

private class Launch(val requestCode: Int, val contract: ActivityResultContract<*, *>, val input: Any?)

/** An activity-result registry that records launches and lets a test answer them. */
private class FakeRegistry : ActivityResultRegistry() {
    val launches = mutableListOf<Launch>()

    override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?) {
        launches += Launch(requestCode, contract, input)
    }

    fun lastOf(type: Class<*>): Launch = launches.last { type.isInstance(it.contract) }
}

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
    private val registry = FakeRegistry()
    private val owner = object : ActivityResultRegistryOwner {
        override val activityResultRegistry: ActivityResultRegistry = registry
    }

    private fun showInfo(
        json: dev.omni.pilot.api.model.BranchInfo = info(),
        lang: Lang = Lang.he,
        location: (() -> Unit)? = { opened += "location" },
    ): BranchInfoEditModel {
        h.fake.on("GET", READ, answer(json))
        val model = kit.infoModel()
        rule.setOmni(lang) {
            CompositionLocalProvider(LocalActivityResultRegistryOwner provides owner) {
                BranchInfoEditScreen(model, images, onDone = { done++ }, onOpenGallery = { opened += "gallery" }, onOpenLocation = location)
            }
        }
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

    @Test fun `the background has its trash and pencil, the worded buttons are in the pencil's window, and Save waits for a change`() {
        showInfo()
        assertTrue(exists("branch-edit-background"))
        assertTrue(exists("branch-edit-background-remove"))
        assertTrue(exists("branch-edit-background-change"))
        assertEquals(0, count(hebrew("media.pick")))
        rule.onNodeWithTag("branch-edit-background-change").performClick()
        rule.waitUntil(5_000) { exists("branch-edit-background-dialog") }
        assertEquals(1, count(hebrew("media.pick")))
        assertEquals(1, count(hebrew("media.takePhoto")))
        rule.onNodeWithTag("branch-edit-background-dialog-cancel").performClick()
        rule.waitUntil(5_000) { !exists("branch-edit-background-dialog") }
        rule.onNodeWithTag("branch-edit-save").assertIsNotEnabled()
        rule.onNodeWithTag("branch-edit-address-en").performScrollTo().performTextInput(" B")
        rule.onNodeWithTag("branch-edit-save").assertIsEnabled()
    }

    @Test fun `a saved WhatsApp number shows with its dashes, and an untouched Save is not a change`() {
        showInfo()
        assertEquals("050-123-4567", rule.onNodeWithTag("branch-edit-whatsapp").editableText())
        assertEquals("03-888-8888", rule.onNodeWithTag("branch-edit-service").editableText())
        rule.onNodeWithTag("branch-edit-save").assertIsNotEnabled()
    }

    @Test fun `a saved number of an impossible length shows as typed and is still that saved number - an address change sends it back, a typed digit makes it invalid`() {
        showInfo(info(whatsapp = "+97250123"))
        assertEquals("050-123", rule.onNodeWithTag("branch-edit-whatsapp").editableText())
        rule.onNodeWithTag("branch-edit-save").assertIsNotEnabled()
        rule.onNodeWithTag("branch-edit-address-he").performScrollTo().performTextInput(" x")
        rule.onNodeWithTag("branch-edit-save").assertIsEnabled()
        rule.onNodeWithTag("branch-edit-save").performClick()
        rule.waitUntil(5_000) { h.fake.requestsTo("PUT", INFO).isNotEmpty() }
        assertTrue(h.fake.requestsTo("PUT", INFO).single().body.contains("\"whatsapp_phone_e164\":\"+97250123\""))
    }

    @Test fun `a digit typed into a saved number of an impossible length shows the invalid-number error and sends nothing`() {
        showInfo(info(whatsapp = "+97250123"))
        rule.onNodeWithTag("branch-edit-whatsapp").performScrollTo().performTextInput("4")
        rule.onNodeWithTag("branch-edit-save").performClick()
        rule.waitUntil(5_000) { count(hebrew("branchEdit.phoneInvalid")) == 1 }
        assertTrue(h.fake.requestsTo("PUT", INFO).isEmpty())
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

    // The background photo controls (S28) -----------------------------------------------------------------------------

    private val remove = "branch-edit-background-remove"
    private val change = "branch-edit-background-change"
    private val add = "branch-edit-background-add"
    private val dialog = "branch-edit-background-dialog"

    private fun description(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().config[SemanticsProperties.ContentDescription]

    private fun iconOf(tag: String) = rule.onNode(hasTestTag("button-icon") and hasAnyAncestor(hasTestTag(tag)), useUnmergedTree = true)
        .fetchSemanticsNode().config[dev.omni.pilot.ui.glass.TitleIconName]

    private fun left(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().positionInRoot.x

    @Test fun `a stored background has a 48 dp trash and pencil over a top fade, in outline form, and no worded buttons under it`() {
        showInfo()
        for (tag in listOf(remove, change)) rule.onNodeWithTag(tag).assertWidthIsEqualTo(48.dp).assertHeightIsEqualTo(48.dp)
        assertEquals(listOf(hebrew("media.remove")), description(remove))
        assertEquals(listOf(hebrew("branchEdit.backgroundEdit")), description(change))
        assertEquals("TrashOutline", iconOf(remove))
        assertEquals("PencilSimpleOutline", iconOf(change))
        assertTrue(exists("branch-edit-background-fade"))
        assertFalse(exists(add))
        assertTrue(exists("branch-edit-background-preview"))
        assertEquals(0, count(hebrew("media.pick")))
        assertEquals(0, count(hebrew("media.takePhoto")))
        assertEquals(0, count(hebrew("media.remove")))
    }

    @Test fun `with no background there is a 48 dp plus in the frame, no trash and no fade`() {
        showInfo(info(background = false))
        rule.onNodeWithTag(add).assertWidthIsEqualTo(48.dp).assertHeightIsEqualTo(48.dp)
        assertEquals(listOf(hebrew("branchEdit.backgroundAdd")), description(add))
        assertEquals("Plus", iconOf(add))
        assertFalse(exists(remove))
        assertFalse(exists(change))
        assertFalse(exists("branch-edit-background-fade"))
    }

    @Test fun `the trash sets the draft to remove at once, with no dialog and nothing sent, and the plus takes its place`() {
        val model = showInfo()
        rule.onNodeWithTag(remove).performClick()
        rule.waitUntil(5_000) { exists(add) }
        assertEquals(PictureSlot.Remove, model.state.value.draft.background)
        assertFalse(exists(dialog))
        assertFalse(exists(remove))
        assertFalse(exists(change))
        assertTrue(h.fake.requestsTo("PUT", INFO).isEmpty())
        rule.onNodeWithTag("branch-edit-save").assertIsEnabled()
    }

    @Test fun `the pencil opens a centred window with Choose photo, Take photo, Crop the Picture and Cancel, and Cancel closes it`() {
        showInfo()
        assertFalse(exists(dialog))
        rule.onNodeWithTag(change).performClick()
        rule.waitUntil(5_000) { exists(dialog) }
        for (tag in listOf("pick", "take", "crop", "cancel")) assertTrue(tag, exists("$dialog-$tag"))
        assertEquals(1, count(hebrew("branchEdit.backgroundEdit")))
        assertEquals(1, count(hebrew("media.pick")))
        assertEquals(1, count(hebrew("media.takePhoto")))
        assertEquals(1, count(hebrew("common.cancel")))
        assertEquals("Images", iconOf("$dialog-pick"))
        assertEquals("Camera", iconOf("$dialog-take"))
        rule.onNodeWithTag("$dialog-cancel").performClick()
        rule.waitUntil(5_000) { !exists(dialog) }
        assertTrue("Cancel opens no picker", registry.launches.isEmpty())
    }

    @Test fun `the plus opens the same window titled Add Background Photo, without Crop the Picture`() {
        showInfo(info(background = false))
        rule.onNodeWithTag(add).performClick()
        rule.waitUntil(5_000) { exists(dialog) }
        assertEquals(1, count(hebrew("branchEdit.backgroundAdd")))
        assertTrue(exists("$dialog-pick"))
        assertTrue(exists("$dialog-take"))
        assertTrue(exists("$dialog-cancel"))
        assertFalse(exists("$dialog-crop"))
    }

    @Test fun `Choose photo closes the window and opens the picker`() {
        showInfo()
        rule.onNodeWithTag(change).performClick()
        rule.waitUntil(5_000) { exists(dialog) }
        rule.onNodeWithTag("$dialog-pick").performClick()
        rule.waitUntil(5_000) { !exists(dialog) }
        assertEquals(1, registry.launches.count { it.contract is ActivityResultContracts.PickVisualMedia })
    }

    @Test fun `a picture delivered after the window has closed still reaches the background slot`() {
        val model = showInfo()
        rule.onNodeWithTag(change).performClick()
        rule.waitUntil(5_000) { exists(dialog) }
        rule.onNodeWithTag("$dialog-pick").performClick()
        rule.waitUntil(5_000) { !exists(dialog) }
        val launch = registry.lastOf(ActivityResultContracts.PickVisualMedia::class.java)
        rule.runOnUiThread { registry.dispatchResult(launch.requestCode, h.gallery()) }
        rule.waitUntil(5_000) { exists("crop-screen") }
        assertTrue("a first pick keeps 'Use the whole picture'", exists("crop-skip"))
        rule.onNodeWithTag("crop-skip").performClick()
        rule.waitUntil(10_000) { model.state.value.draft.background is PictureSlot.New }
        rule.waitUntil(5_000) { !exists("crop-screen") }
    }

    @Test fun `Crop the Picture on a just-picked photo opens the crop without Use the whole picture, and Back keeps the photo`() {
        val model = showInfo()
        model.pickAndKeep(h.gallery())
        rule.waitUntil(5_000) { exists(change) && !exists("crop-screen") }
        val before = model.state.value.draft.background
        rule.onNodeWithTag(change).performClick()
        rule.waitUntil(5_000) { exists(dialog) }
        rule.onNodeWithTag("$dialog-crop").performClick()
        rule.waitUntil(10_000) { exists("crop-screen") }
        assertFalse(exists(dialog))
        assertTrue(exists("crop-apply"))
        assertFalse("no whole-picture choice on a re-crop", exists("crop-skip"))
        model.cropCancelled()
        rule.waitUntil(5_000) { !exists("crop-screen") }
        assertEquals(before, model.state.value.draft.background)
        assertTrue(exists(change))
    }

    @Test fun `Crop the Picture on the saved photo downloads it, opens the crop, and Apply makes the draft a new picture`() {
        val model = showInfo()
        rule.onNodeWithTag(change).performClick()
        rule.waitUntil(5_000) { exists(dialog) }
        rule.onNodeWithTag("$dialog-crop").performClick()
        rule.waitUntil(10_000) { exists("crop-screen") }
        assertEquals(1, kit.savedLoads.size)
        assertFalse(exists("crop-skip"))
        rule.onNodeWithTag("crop-apply").performClick()
        rule.waitUntil(10_000) { model.state.value.draft.background is PictureSlot.New }
        rule.waitUntil(5_000) { !exists("crop-screen") }
        assertTrue(exists(remove))
    }

    @Test fun `a failed download shows the load message, opens no crop and keeps the draft`() {
        kit.savedPhoto = { _, _ -> null }
        val model = showInfo()
        rule.onNodeWithTag(change).performClick()
        rule.waitUntil(5_000) { exists(dialog) }
        rule.onNodeWithTag("$dialog-crop").performClick()
        rule.waitUntil(10_000) { exists("branch-edit-error") }
        assertEquals(1, count(hebrew("viewer.loadFailed")))
        assertFalse(exists("crop-screen"))
        assertFalse(exists(dialog))
        assertEquals(PictureSlot.Keep, model.state.value.draft.background)
        assertTrue(exists(change))
    }

    @Test fun `in Hebrew the trash is right of the pencil, in English left of it`() {
        showInfo(lang = Lang.he)
        assertTrue("trash right of the pencil in Hebrew", left(remove) > left(change))
    }

    @Test fun `in English the trash is left of the pencil`() {
        showInfo(lang = Lang.en)
        assertTrue("trash left of the pencil in English", left(remove) < left(change))
    }

    @Test fun `media locked shows the picture only, with no trash, pencil or plus`() {
        showInfo(info(mediaComplete = false))
        assertTrue(exists("branch-edit-background-preview"))
        for (tag in listOf(remove, change, add, "branch-edit-background-fade")) assertFalse(tag, exists(tag))
    }

    @Test fun `media locked with no background shows no plus`() {
        showInfo(info(mediaComplete = false, background = false))
        for (tag in listOf(remove, change, add)) assertFalse(tag, exists(tag))
    }

    @Test fun `while a Save is out the trash, pencil and plus are disabled`() {
        val hold = h.fake.hold("PUT", INFO)
        h.fake.on("PUT", INFO, Answer.problem(500, "INTERNAL"))
        val model = showInfo()
        rule.onNodeWithTag("branch-edit-address-en").performScrollTo().performTextInput(" B")
        rule.onNodeWithTag("branch-edit-save").performClick()
        rule.waitUntil(5_000) { hold.isReached && model.state.value.busy }
        rule.waitForIdle()
        rule.onNodeWithTag(remove).assertIsNotEnabled()
        rule.onNodeWithTag(change).assertIsNotEnabled()
        hold.release()
        rule.waitUntil(5_000) { !model.state.value.busy }
        rule.waitForIdle()
        rule.onNodeWithTag(remove).assertIsEnabled()
        rule.onNodeWithTag(change).assertIsEnabled()
    }

    @Test fun `while a Save is out the plus is disabled`() {
        val hold = h.fake.hold("PUT", INFO)
        h.fake.on("PUT", INFO, Answer.problem(500, "INTERNAL"))
        val model = showInfo(info(background = false))
        rule.onNodeWithTag("branch-edit-address-en").performScrollTo().performTextInput(" B")
        rule.onNodeWithTag("branch-edit-save").performClick()
        rule.waitUntil(5_000) { hold.isReached && model.state.value.busy }
        rule.waitForIdle()
        rule.onNodeWithTag(add).assertIsNotEnabled()
        hold.release()
        rule.waitUntil(5_000) { !model.state.value.busy }
    }

    @Test fun `while a picture is being prepared the trash and pencil are disabled`() {
        val model = showInfo()
        h.gate = java.util.concurrent.CountDownLatch(1)
        model.picked(SLOT_BACKGROUND, h.gallery())
        rule.waitUntil(5_000) { model.state.value.pick.preparing }
        rule.waitForIdle()
        rule.onNodeWithTag(remove).assertIsNotEnabled()
        rule.onNodeWithTag(change).assertIsNotEnabled()
        h.gate!!.countDown()
        rule.waitUntil(10_000) { exists("crop-screen") }
    }
}
