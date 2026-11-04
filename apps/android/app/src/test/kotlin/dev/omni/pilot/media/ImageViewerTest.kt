package dev.omni.pilot.media

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.click
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.ui.LocalBottomInset
import dev.omni.pilot.testing.english
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class ImageViewerTest {
    @get:Rule val rule = createComposeRule()

    private val refused = RemoteImages(OkHttpClient.Builder().addInterceptor(Interceptor { chain ->
        Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(403).message("m")
            .body(ByteArray(0).toResponseBody("image/png".toMediaType())).build()
    }).build())

    private val images = listOf(
        ViewerImage("m1", "https://x/1", "one"),
        ViewerImage("m2", "https://x/2", "two"),
        ViewerImage("m3", "https://x/3", "three"),
    )

    private fun label(lang: Lang, n: Int) =
        if (lang == Lang.he) hebrew("viewer.pictureOf", "n" to n, "total" to 3) else english("viewer.pictureOf", "n" to n, "total" to 3)

    private fun shown(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun show(lang: Lang = Lang.he, start: Int = 0, onClose: () -> Unit = {}) =
        rule.setOmni(lang) { ImageViewer(images, start, refused, onClose, {}) }

    @Test fun `under a bottom bar the viewer stays clear of it, so Close is not behind the bar`() {
        rule.setOmni(Lang.he) {
            CompositionLocalProvider(LocalBottomInset provides 80.dp) { ImageViewer(images, 0, refused, {}, {}) }
        }
        rule.waitForIdle()
        val close = rule.onNodeWithTag("viewer-close").getUnclippedBoundsInRoot()
        val root = rule.onRoot().getUnclippedBoundsInRoot()
        assertTrue("close bottom ${close.bottom} must be at least 80dp above the viewer's bottom ${root.bottom}", close.bottom <= root.bottom - 80.dp)
    }

    @Test fun `starts at start and Next moves in list order`() {
        show(start = 1)
        rule.waitUntil(5_000) { shown(label(Lang.he, 2)) }
        rule.onNodeWithTag("viewer-next").performClick()
        rule.waitUntil(5_000) { shown(label(Lang.he, 3)) }
    }

    @Test fun `Previous is disabled on the first and Next on the last`() {
        show()
        rule.onNodeWithTag("viewer-previous").assertIsNotEnabled()
        rule.onNodeWithTag("viewer-next").assertIsEnabled()
        rule.onNodeWithTag("viewer-next").performClick()
        rule.waitUntil(5_000) { shown(label(Lang.he, 2)) }
        rule.onNodeWithTag("viewer-previous").assertIsEnabled()
        rule.onNodeWithTag("viewer-next").performClick()
        rule.waitUntil(5_000) { shown(label(Lang.he, 3)) }
        rule.onNodeWithTag("viewer-next").assertIsNotEnabled()
        rule.onNodeWithTag("viewer-previous").assertIsEnabled()
    }

    @Test fun `a tap with a small move still presses Close, Next and Previous`() {
        var closed = 0
        show(start = 1, onClose = { closed++ })
        rule.waitUntil(5_000) { shown(label(Lang.he, 2)) }
        rule.onNodeWithTag("viewer-next").performTouchInput { down(center); moveBy(Offset(1f, 0f)); up() }
        rule.waitUntil(5_000) { shown(label(Lang.he, 3)) }
        rule.onNodeWithTag("viewer-previous").performTouchInput { down(center); moveBy(Offset(1f, 0f)); up() }
        rule.waitUntil(5_000) { shown(label(Lang.he, 2)) }
        rule.onNodeWithTag("viewer-close").performTouchInput { down(center); moveBy(Offset(1f, 0f)); up() }
        assertEquals(1, closed)
    }

    @Test fun `a tap on an empty area of the viewer does not reach the tab behind it`() {
        var behindTaps = 0
        rule.setOmni(Lang.he) {
            Box(Modifier.fillMaxSize().clickable { behindTaps++ }) { ImageViewer(images, 0, refused, {}, {}) }
        }
        rule.onNodeWithTag("image-viewer", useUnmergedTree = true).performTouchInput { click(Offset(4f, 4f)) }
        rule.waitForIdle()
        assertEquals(0, behindTaps)
    }

    @Test fun `a tap at the viewer's edge does not reach the page drawn behind it`() {
        // As in the app: the page and the viewer are siblings, the viewer drawn over the page.
        var behindTaps = 0
        rule.setOmni(Lang.he) {
            Box(Modifier.fillMaxSize()) {
                Box(Modifier.fillMaxSize().clickable { behindTaps++ })
                ImageViewer(images, 0, refused, {}, {})
            }
        }
        // In root coordinates: the viewer's tag sits inside its padding.
        rule.onRoot().performTouchInput {
            click(Offset(4f, 4f)); click(Offset(4f, height / 2f)); click(Offset(width - 4f, height / 2f))
        }
        rule.waitForIdle()
        assertEquals(0, behindTaps)
    }

    @Test fun `Close calls onClose`() {
        var closed = 0
        show(onClose = { closed++ })
        rule.onNodeWithTag("viewer-close").performClick()
        assertEquals(1, closed)
    }

    @Test fun `in Hebrew a swipe to the right goes to the next picture`() {
        show(Lang.he)
        rule.onNodeWithTag("viewer-pager").performTouchInput { swipeRight() }
        rule.waitUntil(5_000) { shown(label(Lang.he, 2)) }
    }

    @Test fun `in English a swipe to the left goes to the next picture`() {
        show(Lang.en)
        rule.onNodeWithTag("viewer-pager").performTouchInput { swipeLeft() }
        rule.waitUntil(5_000) { shown(label(Lang.en, 2)) }
    }

    @Test fun `a picture that cannot load says so instead of spinning`() {
        val expired = java.util.concurrent.atomic.AtomicInteger()
        rule.setOmni(Lang.en) { ImageViewer(images.take(1), 0, refused, {}, { expired.incrementAndGet() }) }
        rule.waitUntil(5_000) { shown(english("viewer.loadFailed")) }
        rule.onNodeWithTag("viewer-load-failed").assertExists()
        rule.onNodeWithTag("viewer-close").assertIsEnabled()
        assertEquals(1, expired.get())
    }
}
