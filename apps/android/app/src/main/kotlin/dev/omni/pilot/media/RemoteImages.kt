package dev.omni.pilot.media

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient

private const val MAX_SIDE = 4096
private const val MAX_PIXELS = 16_000_000L

/** The most bytes one picture download may have; the sign-in screen's remembered photo uses the same limit. */
internal const val MAX_IMAGE_BYTES = 10_485_760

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
 * decoded down to the size asked for; decoded pictures are kept in memory, keyed by `media_id` (never by the link, which
 * changes). With a [disk] cache and a signed-in [owner] the downloaded bytes are also kept in the app's private folder
 * (D430, which replaces the earlier rule that nothing goes to disk): a load reads memory, then disk, then the network.
 * Every photo is private (D230), so [clear] erases the disk as well.
 */
class RemoteImages(
    private val http: OkHttpClient,
    private val maxBytes: Int = MAX_IMAGE_BYTES,
    cacheBytes: Int = 32 * 1024 * 1024,
    private val io: CoroutineDispatcher = Dispatchers.IO,
    private val disk: DiskImageCache? = null,
    private val owner: () -> String? = { null },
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
        // With nobody signed in the disk is neither read nor written.
        val who = owner()
        val store = if (who != null) disk else null
        if (store != null && who != null) {
            val saved = store.get(who, mediaId, variant)
            if (saved != null) {
                val entry = withContext(io) { decode(saved, targetPx) }
                if (entry != null) return remember(started, mediaId, variant, entry)
                // Bytes that do not decode are a corrupt file: it goes, and the picture is downloaded and stored again.
                store.remove(who, mediaId, variant)
            }
        }
        val bytes = http.downloadLimited(url, maxBytes) ?: return null
        val entry = withContext(io) { decode(bytes, targetPx) } ?: return null
        val shown = remember(started, mediaId, variant, entry)
        if (store != null && who != null) {
            // Kept even if the caller leaves meanwhile; the check inside the disk lock drops it after a sign-out or an
            // owner change, which is why it asks the generation and the owner again.
            withContext(NonCancellable) {
                store.put(who, mediaId, variant, bytes) { started == generation.get() && owner() == who }
            }
        }
        return shown
    }

    /**
     * The stored picture's whole file, for editing it again (the crop screen): the disk cache first, then the network, within
     * [maxBytes]. Null on any failure, or when what came is not a picture. A kept file that is not a picture is removed and
     * the picture downloaded again; a download is kept on disk as [load] keeps it (same owner and sign-out rules).
     */
    suspend fun bytes(mediaId: String, variant: ImageVariant, url: String): ByteArray? {
        val started = generation.get()
        val who = owner()
        val store = if (who != null) disk else null
        if (store != null && who != null) {
            val saved = store.get(who, mediaId, variant)
            if (saved != null) {
                if (withContext(io) { isPicture(saved) }) return saved
                store.remove(who, mediaId, variant)
            }
        }
        val bytes = http.downloadLimited(url, maxBytes) ?: return null
        if (!withContext(io) { isPicture(bytes) }) return null
        if (store != null && who != null) {
            withContext(NonCancellable) {
                store.put(who, mediaId, variant, bytes) { started == generation.get() && owner() == who }
            }
        }
        return bytes
    }

    private fun isPicture(bytes: ByteArray): Boolean {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        return bounds.outWidth > 0 && bounds.outHeight > 0
    }

    /** The session ended while a load was on its way: the picture is returned but never kept for the next account. */
    private fun remember(started: Int, mediaId: String, variant: ImageVariant, entry: Entry): ImageBitmap {
        if (started == generation.get()) synchronized(cache) { if (started == generation.get()) cache.put("$mediaId/$variant", entry) }
        return entry.bitmap.asImageBitmap()
    }

    /**
     * Called on sign-out, when a session ends and when another person signs in: empties the memory and wipes the disk.
     * A load that began earlier still returns its picture but does not store it, in memory or on disk.
     */
    suspend fun clear() {
        synchronized(cache) {
            generation.incrementAndGet()
            cache.evictAll()
        }
        disk?.wipe()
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
