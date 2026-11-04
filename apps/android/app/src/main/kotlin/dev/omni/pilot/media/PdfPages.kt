package dev.omni.pilot.media

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import java.io.Closeable
import java.io.File
import kotlin.math.sqrt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

private const val MAX_WIDTH = 4096
private const val MAX_PIXELS = 16_000_000L

/** The pages of one open PDF. [render] and [close] never overlap. */
interface PdfPages : Closeable {
    val count: Int

    /** Page [index] (0-based) drawn [widthPx] wide, capped at 4096 px wide and 16,000,000 pixels. */
    suspend fun render(index: Int, widthPx: Int): Bitmap
}

/** The bitmap size for a page of [pageWidth] x [pageHeight] drawn about [widthPx] wide, within the caps. */
internal fun renderSize(pageWidth: Int, pageHeight: Int, widthPx: Int): Pair<Int, Int> {
    var w = widthPx.coerceIn(1, MAX_WIDTH)
    var h = (pageHeight.toLong() * w / pageWidth.coerceAtLeast(1)).coerceAtLeast(1)
    if (w.toLong() * h > MAX_PIXELS) {
        val scale = sqrt(MAX_PIXELS.toDouble() / (w.toDouble() * h.toDouble()))
        w = (w * scale).toInt().coerceAtLeast(1)
        h = (pageHeight.toLong() * w / pageWidth.coerceAtLeast(1)).coerceAtLeast(1)
        while (w.toLong() * h > MAX_PIXELS && w > 1) {
            w -= 1
            h = (pageHeight.toLong() * w / pageWidth.coerceAtLeast(1)).coerceAtLeast(1)
        }
    }
    // At a width of 1 the loop cannot shrink further, so a very tall page is cut to the cap here.
    return w to h.coerceAtMost(MAX_PIXELS / w).coerceAtLeast(1).toInt()
}

/**
 * Opens [file] with the platform renderer, or returns null when it cannot (damaged, password-protected, empty). A
 * renderer that was never built does not own the descriptor, so it is closed here.
 */
fun openPdfPages(file: File): PdfPages? {
    val descriptor = try {
        ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    } catch (_: Exception) {
        return null
    }
    val renderer = try {
        PdfRenderer(descriptor)
    } catch (_: Exception) {
        runCatching { descriptor.close() }
        return null
    }
    if (renderer.pageCount <= 0) {
        runCatching { renderer.close() }
        return null
    }
    return RendererPages(renderer)
}

private class RendererPages(private val renderer: PdfRenderer) : PdfPages {
    private val lock = Mutex()
    private var closed = false
    override val count: Int = renderer.pageCount

    override suspend fun render(index: Int, widthPx: Int): Bitmap = withContext(Dispatchers.IO) {
        lock.withLock {
            check(!closed) { "closed" }
            val page = renderer.openPage(index)
            try {
                val (w, h) = renderSize(page.width, page.height, widthPx)
                val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                bitmap.eraseColor(Color.WHITE)
                page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                bitmap
            } finally {
                page.close()
            }
        }
    }

    /** Waits for a render in progress; closing the renderer closes its descriptor. */
    override fun close() {
        runBlocking {
            lock.withLock {
                if (!closed) {
                    closed = true
                    renderer.close()
                }
            }
        }
    }
}
