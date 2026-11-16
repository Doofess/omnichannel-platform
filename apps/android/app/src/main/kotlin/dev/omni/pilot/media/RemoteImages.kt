package dev.omni.pilot.media

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.util.concurrent.atomic.AtomicInteger
import kotlin.coroutines.resume
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.Callback
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response

private const val MAX_SIDE = 4096
private const val MAX_PIXELS = 16_000_000L
private const val CHUNK = 8192

/**
 * The largest power of two that keeps the shorter side at or above [targetPx], raised until the decoded size is at
 * most 4096 px on the longest side and 16,000,000 pixels.
 */
internal fun sampleSize(width: Int, height: Int, targetPx: Int): Int {
    var sample = 1
    val shorter = minOf(width, height)
    while (shorter / (sample * 2) >= targetPx) sample *= 2
    fun down(side: Int) = (side + sample - 1) / sample
    while (maxOf(down(width), down(height)) > MAX_SIDE || down(width).toLong() * down(height) > MAX_PIXELS) sample *= 2
    return sample
}

/** Which stored version of a picture: the small one (at most 480 px) or the full one. They are cached apart. */
enum class ImageVariant { Small, Full }

/**
 * Stored pictures without a library (plan 37 ruling 1). The signed link is fetched on the app's own HTTP client and
 * decoded down to the size asked for; pictures are kept in memory only, keyed by `media_id` (never by the link, which
 * changes), and nothing is written to disk because every photo is private (D230).
 */
class RemoteImages(
    private val http: OkHttpClient,
    private val maxBytes: Int = 10_485_760,
    cacheBytes: Int = 32 * 1024 * 1024,
    private val io: CoroutineDispatcher = Dispatchers.IO,
) {
    private class Entry(val bitmap: Bitmap, val fullSize: Boolean)

    private val cache = object : LruCache<String, Entry>(cacheBytes) {
        override fun sizeOf(key: String, value: Entry): Int = value.bitmap.byteCount
    }
    private val generation = AtomicInteger()

    private fun Entry.answers(targetPx: Int) = fullSize || minOf(bitmap.width, bitmap.height) >= targetPx

    /** What the cache already holds for this size, without a request. */
    fun cached(mediaId: String, variant: ImageVariant, targetPx: Int): ImageBitmap? =
        synchronized(cache) { cache.get("$mediaId/$variant") }?.takeIf { it.answers(targetPx) }?.bitmap?.asImageBitmap()

    fun cached(mediaId: String, targetPx: Int): ImageBitmap? = cached(mediaId, ImageVariant.Full, targetPx)

    suspend fun load(mediaId: String, url: String, targetPx: Int): ImageBitmap? = load(mediaId, ImageVariant.Full, url, targetPx)

    /** Null on any failure: a refused answer, a body over the limit, bytes that are not a picture. */
    suspend fun load(mediaId: String, variant: ImageVariant, url: String, targetPx: Int): ImageBitmap? {
        cached(mediaId, variant, targetPx)?.let { return it }
        val started = generation.get()
        val entry = fetch(url, targetPx) ?: return null
        // The session ended while this was on its way: the picture is returned but never kept for the next account.
        if (started == generation.get()) synchronized(cache) { if (started == generation.get()) cache.put("$mediaId/$variant", entry) }
        return entry.bitmap.asImageBitmap()
    }

    /** Called on sign-out. A load that began earlier still returns its picture but does not store it. */
    fun clear() {
        synchronized(cache) {
            generation.incrementAndGet()
            cache.evictAll()
        }
    }

    private suspend fun fetch(url: String, targetPx: Int): Entry? {
        val bytes = download(url) ?: return null
        return withContext(io) { decode(bytes, targetPx) }
    }

    /**
     * Enqueued rather than executed so that leaving the load cancels the call, which interrupts a blocked connect or
     * read; the body is read on the HTTP client's own thread.
     */
    private suspend fun download(url: String): ByteArray? = suspendCancellableCoroutine { cont ->
        val call = try {
            http.newCall(Request.Builder().url(url).build())
        } catch (_: IllegalArgumentException) {
            cont.resume(null)
            return@suspendCancellableCoroutine
        }
        cont.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                cont.resume(null)
            }

            override fun onResponse(call: Call, response: Response) {
                val bytes = try {
                    response.use {
                        val body = it.body
                        // Cancelled before the response closes, so the transport never drains what is left of the body.
                        if (!it.isSuccessful || body.contentLength() > maxBytes) {
                            call.cancel()
                            null
                        } else {
                            readLimited(body.source()) ?: run { call.cancel(); null }
                        }
                    }
                } catch (_: Exception) {
                    null
                }
                cont.resume(bytes)
            }
        })
    }

    /** The limit is counted while reading, whatever `Content-Length` says; null once it is passed. */
    private fun readLimited(source: okio.BufferedSource): ByteArray? {
        val out = ByteArrayOutputStream()
        val chunk = ByteArray(CHUNK)
        var total = 0L
        while (true) {
            val n = source.read(chunk)
            if (n < 0) break
            total += n
            if (total > maxBytes) return null
            out.write(chunk, 0, n)
        }
        return out.toByteArray()
    }

    private fun decode(bytes: ByteArray, targetPx: Int): Entry? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        val sample = sampleSize(bounds.outWidth, bounds.outHeight, targetPx)
        val options = BitmapFactory.Options().apply { inSampleSize = sample }
        val bitmap = try {
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
        } catch (_: OutOfMemoryError) {
            null
        } ?: return null
        return Entry(bitmap, fullSize = sample == 1)
    }
}
