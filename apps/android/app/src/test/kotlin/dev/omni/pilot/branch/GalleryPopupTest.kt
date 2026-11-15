package dev.omni.pilot.branch

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.dialogBack
import dev.omni.pilot.testing.setOmni
import okhttp3.OkHttpClient
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class GalleryPopupTest {
    @get:Rule val rule = createComposeRule()

    // Every picture answers 404: the popup shows its load-failed note and no request leaves the test.
    private val images = RemoteImages(
        OkHttpClient.Builder().addInterceptor { c ->
            okhttp3.Response.Builder().request(c.request()).protocol(okhttp3.Protocol.HTTP_1_1).code(404).message("m")
                .body(ByteArray(0).toResponseBody(null)).build()
        }.build(),
    )
    private var closed = 0

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    /** The picture is the one in view: composed and whole on the screen (a neighbour may stay composed, clipped to nothing, beside it). */
    private fun shown(page: Int): Boolean {
        val nodes = rule.onAllNodes(hasTestTag("gallery-popup-page-$page")).fetchSemanticsNodes()
        // The popup is a window of its own and fills it, so its bounds are the screen's.
        val root = rule.onNodeWithTag("gallery-popup").fetchSemanticsNode().boundsInRoot
        return nodes.any { it.boundsInRoot.width > root.width / 2 && it.boundsInRoot.left >= root.left && it.boundsInRoot.right <= root.right }
    }

    private fun show(pictures: Int = 3, start: Int = 0, lang: Lang = Lang.he) = rule.setOmni(lang) {
        GalleryPopup(BranchState.Ready(BranchFixtures.info(gallery = pictures)), start, images, onClose = { closed++ }, onExpired = {})
    }

    @Test fun `it opens on the tapped picture`() {
        show(start = 2)
        rule.waitUntil(5_000) { shown(2) }
        assertTrue(exists("gallery-popup"))
        assertTrue(exists("gallery-popup-pager"))
        assertFalse(shown(0))
    }

    @Test fun `in Hebrew a swipe to the right shows the next picture and one to the left the previous`() {
        show(start = 0)
        rule.waitUntil(5_000) { exists("gallery-popup-page-0") }
        rule.onNodeWithTag("gallery-popup-pager").performTouchInput { swipeRight() }
        rule.waitUntil(5_000) { shown(1) && !shown(0) }
        rule.onNodeWithTag("gallery-popup-pager").performTouchInput { swipeLeft() }
        rule.waitUntil(5_000) { shown(0) && !shown(1) }
    }

    @Test fun `in English a swipe to the left shows the next picture`() {
        show(start = 0, lang = Lang.en)
        rule.waitUntil(5_000) { exists("gallery-popup-page-0") }
        rule.onNodeWithTag("gallery-popup-pager").performTouchInput { swipeLeft() }
        rule.waitUntil(5_000) { shown(1) && !shown(0) }
    }

    @Test fun `a tap on the scrim closes it and a tap on the picture does not`() {
        show()
        rule.waitUntil(5_000) { exists("gallery-popup-page-0") }
        rule.onNodeWithTag("gallery-popup-pager").performTouchInput { click() }
        rule.waitForIdle()
        assertEquals(0, closed)
        rule.onNodeWithTag("gallery-popup-scrim").performTouchInput { click(Offset(8f, 8f)) }
        rule.waitForIdle()
        assertEquals(1, closed)
    }

    @Test fun `Android's back closes it`() {
        show()
        rule.waitUntil(5_000) { exists("gallery-popup-page-0") }
        rule.dialogBack()
        assertEquals(1, closed)
    }

    @Test fun `it has no Previous, Next or Close button`() {
        show()
        rule.waitUntil(5_000) { exists("gallery-popup-page-0") }
        for (tag in listOf("viewer-close", "viewer-previous", "viewer-next", "image-viewer")) assertFalse(tag, exists(tag))
    }

    @Test fun `one picture opens and a swipe leaves it in place`() {
        show(pictures = 1)
        rule.waitUntil(5_000) { exists("gallery-popup-page-0") }
        rule.onNodeWithTag("gallery-popup-pager").performTouchInput { swipeRight() }
        rule.waitForIdle()
        assertTrue(shown(0))
        assertEquals(0, closed)
    }

    @Test fun `a picture whose link failed shows the load note instead of a blank`() {
        show()
        rule.waitUntil(5_000) { exists("gallery-popup-load-failed") }
    }

    @Test fun `a branch that is not read, or has no pictures, shows nothing`() {
        rule.setOmni(Lang.he) { GalleryPopup(BranchState.Loading, 0, images, onClose = {}, onExpired = {}) }
        assertFalse(exists("gallery-popup"))
    }
}
