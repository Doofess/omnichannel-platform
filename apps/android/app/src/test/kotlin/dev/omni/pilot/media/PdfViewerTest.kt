package dev.omni.pilot.media

import android.graphics.Bitmap
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.click
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.ui.LocalBottomInset
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import java.io.File
import java.util.Collections
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.withContext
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
class PdfViewerTest {
    @get:Rule val rule = createComposeRule()

    private val events: MutableList<String> = Collections.synchronizedList(mutableListOf())

    private inner class FakePages(
        override val count: Int = 3,
        private val gate: CompletableDeferred<Unit>? = null,
        private val file: File? = null,
        private val failWith: Throwable? = null,
    ) : PdfPages {
        override suspend fun render(index: Int, widthPx: Int): Bitmap {
            if (failWith != null) throw failWith
            events += "render-start"
            // A real render cannot be interrupted, so the fake ignores cancellation until released.
            if (gate != null) withContext(NonCancellable) { gate.await() }
            events += "render-end"
            return Bitmap.createBitmap(10, 10, Bitmap.Config.ARGB_8888)
        }

        override fun close() {
            events += if (file?.exists() == true) "close(file present)" else "close"
        }
    }

    private fun tempFile(): File = File.createTempFile("cert", ".pdf").also { it.deleteOnExit() }

    private fun shown(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
    private val unreadable get() = hebrew("certificate.pdfUnreadable")
    private fun pageOf(page: Int) = hebrew("viewer.pageOf", "page" to page, "total" to 3)

    @Test
    fun `shows page 1 of 3, Next goes to 2 and fit resets the zoom to 1`() {
        val file = tempFile()
        rule.setOmni(Lang.he) {
            PdfViewer("u1", "תעודה", { file }, { FakePages() }, {}, {})
        }
        rule.waitUntil(5_000) { shown(pageOf(1)) }
        rule.onNodeWithText(hebrew("viewer.nextPage")).performClick()
        rule.waitUntil(5_000) { shown(pageOf(2)) }
        assertTrue(shown("100%"))
        rule.onNodeWithText(hebrew("viewer.zoomIn")).performClick()
        rule.waitForIdle()
        assertTrue(shown("125%"))
        rule.onNodeWithText(hebrew("viewer.zoomIn")).performClick()
        rule.waitForIdle()
        assertTrue(shown("150%"))
        rule.onNodeWithText(hebrew("viewer.fit")).performClick()
        rule.waitForIdle()
        assertTrue(shown("100%"))
    }

    @Test
    fun `under a bottom bar the viewer stays clear of it, so Close is not behind the bar`() {
        rule.setOmni(Lang.he) {
            CompositionLocalProvider(LocalBottomInset provides 80.dp) { PdfViewer("u1", "x", { awaitCancellation() }, { null }, {}, {}) }
        }
        rule.waitForIdle()
        val close = rule.onNodeWithTag("viewer-close").getUnclippedBoundsInRoot()
        val root = rule.onRoot().getUnclippedBoundsInRoot()
        assertTrue("close bottom ${close.bottom} must be at least 80dp above ${root.bottom}", close.bottom <= root.bottom - 80.dp)
    }

    @Test
    fun `a tap on an empty area of the viewer does not reach the tab behind it`() {
        var behindTaps = 0
        rule.setOmni(Lang.he) {
            Box(Modifier.fillMaxSize().clickable { behindTaps++ }) {
                PdfViewer("u1", "תעודה", { awaitCancellation() }, { null }, {}, {})
            }
        }
        rule.onNodeWithTag("pdf-viewer", useUnmergedTree = true).performTouchInput { click(Offset(4f, 4f)) }
        rule.waitForIdle()
        assertEquals(0, behindTaps)
    }

    @Test
    fun `a tap at the viewer's edge does not reach the page drawn behind it`() {
        // As in the app: the page and the viewer are siblings, the viewer drawn over the page.
        var behindTaps = 0
        rule.setOmni(Lang.he) {
            Box(Modifier.fillMaxSize()) {
                Box(Modifier.fillMaxSize().clickable { behindTaps++ })
                PdfViewer("u1", "תעודה", { awaitCancellation() }, { null }, {}, {})
            }
        }
        // In root coordinates: the viewer's tag sits inside its padding.
        rule.onRoot().performTouchInput {
            click(Offset(4f, 4f)); click(Offset(4f, height / 2f)); click(Offset(width - 4f, height / 2f))
        }
        rule.waitForIdle()
        assertEquals(0, behindTaps)
    }

    @Test
    fun `a tap with a small move still presses every button`() {
        val file = tempFile()
        var closed = 0
        rule.setOmni(Lang.he) { PdfViewer("u1", "תעודה", { file }, { FakePages() }, { closed++ }, {}) }
        rule.waitUntil(5_000) { shown(pageOf(1)) }
        fun tap(tag: String) = rule.onNodeWithTag(tag).performTouchInput { down(center); moveBy(Offset(1f, 0f)); up() }
        tap("viewer-next-page")
        rule.waitUntil(5_000) { shown(pageOf(2)) }
        tap("viewer-previous-page")
        rule.waitUntil(5_000) { shown(pageOf(1)) }
        tap("viewer-zoom-in")
        rule.waitUntil(5_000) { shown("125%") }
        tap("viewer-zoom-out")
        rule.waitUntil(5_000) { shown("100%") }
        tap("viewer-zoom-in")
        rule.waitUntil(5_000) { shown("125%") }
        tap("viewer-fit")
        rule.waitUntil(5_000) { shown("100%") }
        tap("viewer-close")
        assertEquals(1, closed)
    }

    @Test
    fun `an open that returns null shows the unreadable text and removes the file`() {
        val file = tempFile()
        rule.setOmni(Lang.he) { PdfViewer("u1", "תעודה", { file }, { null }, {}, {}) }
        rule.waitUntil(5_000) { shown(unreadable) }
        rule.waitUntil(5_000) { !file.exists() }
    }

    @Test
    fun `a failed fetch reports expiry once, a new url fetches again, a later failure does not report`() {
        val expired = AtomicInteger()
        val file = tempFile()
        var url by mutableStateOf("u1")
        rule.setOmni(Lang.he) {
            PdfViewer(url, "תעודה", { if (it == "u2") file else null }, { FakePages() }, {}, { expired.incrementAndGet() })
        }
        rule.waitUntil(5_000) { shown(unreadable) }
        assertEquals(1, expired.get())
        url = "u2"
        rule.waitUntil(5_000) { shown(pageOf(1)) }
        assertFalse(shown(unreadable))
        url = "u3"
        rule.waitUntil(5_000) { shown(unreadable) }
        rule.waitForIdle()
        assertEquals(1, expired.get())
    }

    @Test
    fun `disposed while the fetch is suspended, the fetch is cancelled`() {
        val started = CompletableDeferred<Unit>()
        val cancelled = CompletableDeferred<Boolean>()
        var visible by mutableStateOf(true)
        rule.setOmni(Lang.he) {
            if (visible) PdfViewer("u1", "t", {
                started.complete(Unit)
                try {
                    awaitCancellation()
                } catch (e: CancellationException) {
                    cancelled.complete(true)
                    throw e
                }
            }, { FakePages() }, {}, {})
        }
        rule.waitUntil(5_000) { started.isCompleted }
        visible = false
        rule.waitForIdle()
        rule.waitUntil(5_000) { cancelled.isCompleted }
    }

    @Test
    fun `disposed while a render is suspended, the render ends, then the pages close, then the file goes`() {
        val file = tempFile()
        val gate = CompletableDeferred<Unit>()
        var visible by mutableStateOf(true)
        rule.setOmni(Lang.he) {
            if (visible) PdfViewer("u1", "t", { file }, { FakePages(gate = gate, file = file) }, {}, {})
        }
        rule.waitUntil(5_000) { "render-start" in events }
        visible = false
        rule.waitForIdle()
        Thread.sleep(300)
        assertEquals(listOf("render-start"), events.toList())
        assertTrue(file.exists())
        gate.complete(Unit)
        rule.waitUntil(5_000) { !file.exists() }
        assertEquals(listOf("render-start", "render-end", "close(file present)"), events.toList())
    }

    @Test
    fun `disposed while the document is being opened, the pages that open are still closed and the file goes`() {
        val file = tempFile()
        val opening = java.util.concurrent.CountDownLatch(1)
        val release = java.util.concurrent.CountDownLatch(1)
        var visible by mutableStateOf(true)
        rule.setOmni(Lang.he) {
            if (visible) PdfViewer("u1", "t", { file }, {
                opening.countDown()
                release.await()
                FakePages(file = file)
            }, {}, {})
        }
        assertTrue(opening.await(5, java.util.concurrent.TimeUnit.SECONDS))
        visible = false
        rule.waitForIdle()
        release.countDown()
        rule.waitUntil(5_000) { !file.exists() }
        assertEquals(listOf("close(file present)"), events.toList())
    }

    @Test
    fun `the render size keeps the width and pixel caps`() {
        assertEquals(400 to 800, renderSize(100, 200, 400))
        val (w, h) = renderSize(100, 200, 10_000)
        assertTrue("$w", w <= 4096)
        assertTrue(w.toLong() * h <= 16_000_000)
        val (w2, h2) = renderSize(100, 1000, 4096)
        assertTrue(w2.toLong() * h2 <= 16_000_000)
        assertTrue(w2 >= 1 && h2 >= 1)
    }

    @Test
    fun `renderSize keeps an extremely tall page within the pixel cap`() {
        val (w, h) = renderSize(1, 100_000_000, 1080)
        assertTrue("w=$w h=$h", w >= 1 && h >= 1)
        assertTrue("w=$w h=$h", w.toLong() * h <= 16_000_000)
    }

    @Test
    fun `a page too large to draw shows the unreadable message`() {
        val file = tempFile()
        rule.setOmni(Lang.he) {
            PdfViewer("u1", "תעודה", { file }, { FakePages(failWith = OutOfMemoryError("bitmap")) }, {}, {})
        }
        rule.waitUntil(5_000) { shown(unreadable) }
    }

    @Test
    fun `a failed page closes the document and deletes the file at once`() {
        val file = tempFile()
        rule.setOmni(Lang.he) {
            PdfViewer("u1", "תעודה", { file }, { FakePages(file = file, failWith = IllegalStateException("render")) }, {}, {})
        }
        rule.waitUntil(5_000) { shown(unreadable) }
        rule.waitUntil(5_000) { !file.exists() }
        assertEquals(listOf("close(file present)"), events.toList())
    }
}
