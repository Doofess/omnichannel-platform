package dev.omni.pilot.upload

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.exifinterface.media.ExifInterface
import dev.omni.pilot.media.renderSize
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import kotlin.coroutines.cancellation.CancellationException
import kotlin.math.max
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext

private const val MAX_INPUT_BYTES = 52_428_800L
private const val MAX_PDF_BYTES = 10_485_760L
private const val BUFFER_BYTES = 8192

/** The most pixels one decode may produce: 16 megapixels, 64 MB as ARGB_8888. */
private const val DECODE_PIXEL_BUDGET = 16_000_000L
private const val MAX_SAMPLE = 1 shl 12

/** A capture younger than this is kept at app start: the camera may still be writing it, or a restored screen needs it. */
private const val CAPTURE_MAX_AGE_MS = 3_600_000L

private const val PHOTO_EDGE = 2000
private const val PHOTO_CAP = 5_242_880L
private const val CERTIFICATE_EDGE = 3000
private const val CERTIFICATE_CAP = 10_485_760L
private const val PREVIEW_EDGE = 800
private const val PREVIEW_CAP = 1_048_576L

private const val SMALL_EDGE = 480
private const val SMALL_CAP = 262_144L
private val SMALL_QUALITIES = intArrayOf(80, 60)

private val PHOTO_QUALITIES = intArrayOf(80, 60)
private val CERTIFICATE_QUALITIES = intArrayOf(85)
private val PREVIEW_QUALITIES = intArrayOf(80, 60)

private const val CERTIFICATE_FILE = "certificate_file"
private const val CERTIFICATE_PREVIEW = "certificate_preview"

/**
 * Makes pictures and PDFs ready to upload (plan 37b ruling 3), on [io]. Everything it reads is untrusted: copies are
 * bounded, decoder failures end in a [PrepFailure], and bitmaps are recycled. [open] reads a picked [Uri] (the content
 * resolver in the app); [dir] holds the copies and results, and a failed or cancelled call leaves nothing of its own
 * behind. [renderFirstPage] draws page 1 of a PDF [File] about the given width in pixels, or returns null.
 */
class MediaPrep(
    private val open: (Uri) -> InputStream?,
    private val dir: File,
    private val renderFirstPage: (File, Int) -> Bitmap? = ::renderPdfFirstPage,
    private val io: CoroutineDispatcher = Dispatchers.IO,
) {
    /**
     * A JPEG of at most 2000 px, within 5,242,880 bytes, with the EXIF rotation applied and no metadata. [crop] is
     * in fractions of the oriented picture.
     */
    suspend fun photo(source: Uri, purpose: PhotoPurpose, crop: CropRect? = null): Prep<PreparedFile> =
        withContext(io) {
            val copy = when (val c = copyBounded(source, MAX_INPUT_BYTES, ".src")) {
                is Copied.Failed -> return@withContext Prep.Failed(c.reason)
                is Copied.Ok -> c.file
            }
            try {
                val bitmap = render(copy, PHOTO_EDGE, crop) ?: return@withContext Prep.Failed(PrepFailure.Unreadable)
                val main = try {
                    encode(bitmap, PHOTO_QUALITIES, PHOTO_CAP, purpose.wire)
                } finally {
                    bitmap.recycle()
                }
                if (main !is Prep.Ok) return@withContext main
                // The small version comes from the finished file, through the same encoder; without it the photo fails.
                val reduced = render(main.value.file, SMALL_EDGE, null)
                val small = if (reduced == null) Prep.Failed(PrepFailure.Unreadable) else try {
                    encode(reduced, SMALL_QUALITIES, SMALL_CAP, purpose.wire)
                } finally {
                    reduced.recycle()
                }
                when (small) {
                    is Prep.Failed -> { main.value.file.delete(); small }
                    is Prep.Ok -> Prep.Ok(main.value.copy(small = small.value))
                }
            } finally {
                copy.delete()
            }
        }

    /** A picture certificate: a 3000 px JPEG and its 800 px preview. */
    suspend fun certificateImage(source: Uri): Prep<PreparedCertificate> = withContext(io) {
        val copy = when (val c = copyBounded(source, MAX_INPUT_BYTES, ".src")) {
            is Copied.Failed -> return@withContext Prep.Failed(c.reason)
            is Copied.Ok -> c.file
        }
        try {
            val big = render(copy, CERTIFICATE_EDGE, null) ?: return@withContext Prep.Failed(PrepFailure.Unreadable)
            val file = try {
                encode(big, CERTIFICATE_QUALITIES, CERTIFICATE_CAP, CERTIFICATE_FILE)
            } finally {
                big.recycle()
            }
            if (file is Prep.Failed) return@withContext file
            val prepared = (file as Prep.Ok).value
            // The preview comes from the finished file, which is already upright and has no metadata.
            val small = render(prepared.file, PREVIEW_EDGE, null)
            val preview = if (small == null) Prep.Failed(PrepFailure.Unreadable) else try {
                encode(small, PREVIEW_QUALITIES, PREVIEW_CAP, CERTIFICATE_PREVIEW)
            } finally {
                small.recycle()
            }
            when (preview) {
                is Prep.Failed -> { prepared.file.delete(); preview }
                is Prep.Ok -> Prep.Ok(PreparedCertificate(prepared, preview.value))
            }
        } finally {
            copy.delete()
        }
    }

    /** A PDF certificate: the file as it is (at most 10,485,760 bytes) and a JPEG preview of its first page. */
    suspend fun certificatePdf(source: Uri): Prep<PreparedCertificate> = withContext(io) {
        val copy = when (val c = copyBounded(source, MAX_PDF_BYTES, ".pdf")) {
            is Copied.Failed -> return@withContext Prep.Failed(c.reason)
            is Copied.Ok -> c.file
        }
        var kept = false
        try {
            val page = try {
                renderFirstPage(copy, PREVIEW_EDGE)
            } catch (c: CancellationException) {
                throw c
            } catch (_: Exception) {
                null
            } catch (_: OutOfMemoryError) {
                null
            } ?: return@withContext Prep.Failed(PrepFailure.PdfUnreadable)
            val preview = try {
                encode(page, PREVIEW_QUALITIES, PREVIEW_CAP, CERTIFICATE_PREVIEW)
            } finally {
                page.recycle()
            }
            when (preview) {
                is Prep.Failed -> preview
                is Prep.Ok -> {
                    kept = true
                    Prep.Ok(PreparedCertificate(PreparedFile(copy, "application/pdf", copy.length(), CERTIFICATE_FILE), preview.value))
                }
            }
        } finally {
            if (!kept) copy.delete()
        }
    }

    /** The picture as the cropper shows it: upright, with its longest edge at most [maxEdge]. Null when unreadable. */
    suspend fun cropPreview(source: Uri, maxEdge: Int = 1600): ImageBitmap? = withContext(io) {
        val copy = (copyBounded(source, MAX_INPUT_BYTES, ".src") as? Copied.Ok)?.file ?: return@withContext null
        try {
            render(copy, maxEdge, null)?.asImageBitmap()
        } finally {
            copy.delete()
        }
    }

    /**
     * Copies a picked picture (at most 52,428,800 bytes, else [PrepFailure.TooLarge]) into [dir] and returns the copy.
     * A picker grant is short-lived and [photo] and [cropPreview] each read their source again, so an editor stages the
     * pick first and then works on the copy's file Uri. The caller owns the file and deletes it.
     */
    suspend fun stage(source: Uri): Prep<File> = withContext(io) {
        when (val c = copyBounded(source, MAX_INPUT_BYTES, ".src")) {
            is Copied.Failed -> Prep.Failed(c.reason)
            is Copied.Ok -> Prep.Ok(c.file)
        }
    }

    /**
     * The same as [stage] for a picture already in memory (the stored photo fetched to be cropped again): [bytes] (at most
     * 52,428,800, never empty) become a file in [dir]. The caller owns the file and deletes it.
     */
    suspend fun stageBytes(bytes: ByteArray): Prep<File> = withContext(io) {
        if (bytes.isEmpty()) return@withContext Prep.Failed(PrepFailure.Unreadable)
        if (bytes.size > MAX_INPUT_BYTES) return@withContext Prep.Failed(PrepFailure.TooLarge)
        val target = try {
            dir.mkdirs()
            File.createTempFile("src", ".src", dir)
        } catch (_: IOException) {
            return@withContext Prep.Failed(PrepFailure.Unreadable)
        }
        var done = false
        try {
            target.writeBytes(bytes)
            done = true
            Prep.Ok(target)
        } catch (_: IOException) {
            Prep.Failed(PrepFailure.Unreadable)
        } finally {
            if (!done) target.delete()
        }
    }

    /** A small picture of a prepared JPEG, longest edge at most [px]. Null for a PDF or an unreadable file. */
    suspend fun thumbnail(file: PreparedFile, px: Int): ImageBitmap? = withContext(io) {
        render(file.file, px, null)?.asImageBitmap()
    }

    fun discard(vararg files: PreparedFile) {
        files.forEach {
            it.file.delete()
            it.small?.file?.delete()
        }
    }

    private sealed interface Copied {
        class Ok(val file: File) : Copied
        class Failed(val reason: PrepFailure) : Copied
    }

    /** Copies [source] into [dir], reading at most [limit] bytes plus one buffer before it gives up. */
    private suspend fun copyBounded(source: Uri, limit: Long, suffix: String): Copied {
        val input = try {
            open(source)
        } catch (c: CancellationException) {
            throw c
        } catch (_: Exception) {
            null
        } ?: return Copied.Failed(PrepFailure.Unreadable)
        val target = try {
            dir.mkdirs()
            File.createTempFile("src", suffix, dir)
        } catch (_: IOException) {
            runCatching { input.close() }
            return Copied.Failed(PrepFailure.Unreadable)
        }
        var done = false
        try {
            input.use { reader ->
                FileOutputStream(target).use { writer ->
                    val buffer = ByteArray(BUFFER_BYTES)
                    var total = 0L
                    while (true) {
                        currentCoroutineContext().ensureActive()
                        val n = reader.read(buffer)
                        if (n < 0) break
                        total += n
                        if (total > limit) return Copied.Failed(PrepFailure.TooLarge)
                        writer.write(buffer, 0, n)
                    }
                    if (total == 0L) return Copied.Failed(PrepFailure.Unreadable)
                }
            }
            done = true
            return Copied.Ok(target)
        } catch (c: CancellationException) {
            throw c
        } catch (_: Exception) {
            return Copied.Failed(PrepFailure.Unreadable)
        } finally {
            if (!done) target.delete()
        }
    }

    /**
     * Decodes [input] (sampled so the long edge of the part kept is at least [maxEdge]), applies the EXIF rotation,
     * crops, scales down to [maxEdge] and draws the result on white. Null when the file cannot be decoded.
     */
    private fun render(input: File, maxEdge: Int, crop: CropRect?): Bitmap? {
        var source: Bitmap? = null
        return try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            input.inputStream().use { BitmapFactory.decodeStream(it, null, bounds) }
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
            val orientation = readOrientation(input)
            val turned = orientation in 5..8
            val orientedW = if (turned) bounds.outHeight else bounds.outWidth
            val orientedH = if (turned) bounds.outWidth else bounds.outHeight
            val keptEdge = max(
                orientedW * (crop?.let { it.right.unit() - it.left.unit() } ?: 1f),
                orientedH * (crop?.let { it.bottom.unit() - it.top.unit() } ?: 1f),
            ).toInt().coerceAtLeast(1)
            val options = BitmapFactory.Options().apply {
                inSampleSize = decodeSampleSize(orientedW, orientedH, keptEdge, maxEdge)
                inPreferredConfig = Bitmap.Config.ARGB_8888
            }
            source = input.inputStream().use { BitmapFactory.decodeStream(it, null, options) } ?: return null
            val w = if (turned) source.height else source.width
            val h = if (turned) source.width else source.height
            val box = cropBox(crop, w, h)
            val keptW = box[2] - box[0]
            val keptH = box[3] - box[1]
            val (outW, outH) = scaledSize(keptW, keptH, maxEdge)
            val matrix = orientationMatrix(orientation, source.width, source.height).apply {
                postTranslate(-box[0].toFloat(), -box[1].toFloat())
                postScale(outW / keptW.toFloat(), outH / keptH.toFloat())
            }
            val out = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888)
            Canvas(out).apply {
                drawColor(Color.WHITE)
                drawBitmap(source, matrix, Paint(Paint.FILTER_BITMAP_FLAG))
            }
            out
        } catch (c: CancellationException) {
            throw c
        } catch (_: Exception) {
            null
        } catch (_: OutOfMemoryError) {
            null
        } finally {
            source?.recycle()
        }
    }

    /** Compresses [bitmap] to a JPEG file in [dir], trying each of [qualities] until one fits [cap] bytes. */
    private fun encode(bitmap: Bitmap, qualities: IntArray, cap: Long, purpose: String): Prep<PreparedFile> {
        val file = try {
            dir.mkdirs()
            File.createTempFile("out", ".jpg", dir)
        } catch (_: IOException) {
            return Prep.Failed(PrepFailure.Unreadable)
        }
        var kept = false
        try {
            for (quality in qualities) {
                FileOutputStream(file).use { stream ->
                    if (!bitmap.compress(Bitmap.CompressFormat.JPEG, quality, stream)) {
                        return Prep.Failed(PrepFailure.Unreadable)
                    }
                }
                if (file.length() <= cap) {
                    kept = true
                    return Prep.Ok(PreparedFile(file, "image/jpeg", file.length(), purpose))
                }
            }
            return Prep.Failed(PrepFailure.TooLarge)
        } catch (_: IOException) {
            return Prep.Failed(PrepFailure.Unreadable)
        } finally {
            if (!kept) file.delete()
        }
    }
}

/**
 * Deletes what a crash left under [cacheDir]; run at app start. `media-prep/` is emptied. `captures/` keeps files
 * changed within the last hour (a process killed while the camera app was open must still find its photo).
 */
fun sweepMediaTemp(cacheDir: File, now: Long = System.currentTimeMillis()) {
    File(cacheDir, "media-prep").listFiles()?.forEach { removeMediaTemp(it) }
    File(cacheDir, "captures").listFiles()?.forEach {
        if (now - it.lastModified() > CAPTURE_MAX_AGE_MS) removeMediaTemp(it)
    }
}

/**
 * Deletes [file], and what is under it, children first. A pick or a capture may delete an entry while the sweep runs, and
 * `deleteRecursively` asserts its root is still a directory when its walk starts, so it throws for an entry that went in
 * between. Here `listFiles` of anything that is not (or is no longer) a folder is null and a `delete` of an entry that is
 * gone just returns false, so nothing throws.
 */
internal fun removeMediaTemp(file: File) {
    file.listFiles()?.forEach { removeMediaTemp(it) }
    file.delete()
}

/**
 * Page 1 of the PDF [file] drawn on white about [widthPx] wide, or null when the platform renderer cannot open it
 * (damaged, password-protected, empty). Opened like `media/PdfPages.kt`.
 */
fun renderPdfFirstPage(file: File, widthPx: Int): Bitmap? {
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
    try {
        if (renderer.pageCount <= 0) return null
        val page = renderer.openPage(0)
        try {
            val (w, h) = renderSize(page.width, page.height, widthPx)
            val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
            bitmap.eraseColor(Color.WHITE)
            page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
            return bitmap
        } finally {
            page.close()
        }
    } catch (_: Exception) {
        return null
    } finally {
        renderer.close()
    }
}

/**
 * The matrix that turns an upright-needed [width] x [height] bitmap into the picture EXIF [orientation] (1..8) says it
 * is, landing in the box from (0,0) to the oriented size. Unknown values leave the picture as it is.
 */
internal fun orientationMatrix(orientation: Int, width: Int, height: Int): Matrix {
    val w = width.toFloat()
    val h = height.toFloat()
    // x' = a*x + b*y + c, y' = d*x + e*y + f
    val rows = when (orientation) {
        ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> floatArrayOf(-1f, 0f, w, 0f, 1f, 0f)
        ExifInterface.ORIENTATION_ROTATE_180 -> floatArrayOf(-1f, 0f, w, 0f, -1f, h)
        ExifInterface.ORIENTATION_FLIP_VERTICAL -> floatArrayOf(1f, 0f, 0f, 0f, -1f, h)
        ExifInterface.ORIENTATION_TRANSPOSE -> floatArrayOf(0f, 1f, 0f, 1f, 0f, 0f)
        ExifInterface.ORIENTATION_ROTATE_90 -> floatArrayOf(0f, -1f, h, 1f, 0f, 0f)
        ExifInterface.ORIENTATION_TRANSVERSE -> floatArrayOf(0f, -1f, h, -1f, 0f, w)
        ExifInterface.ORIENTATION_ROTATE_270 -> floatArrayOf(0f, 1f, 0f, -1f, 0f, w)
        else -> floatArrayOf(1f, 0f, 0f, 0f, 1f, 0f)
    }
    return Matrix().apply { setValues(rows + floatArrayOf(0f, 0f, 1f)) }
}

/** [width] x [height] shrunk to a longest edge of [maxEdge], never enlarged and never below 1 px. */
internal fun scaledSize(width: Int, height: Int, maxEdge: Int): Pair<Int, Int> {
    val longest = max(width, height)
    if (longest <= maxEdge) return width.coerceAtLeast(1) to height.coerceAtLeast(1)
    val scale = maxEdge.toDouble() / longest
    return (width * scale).roundToInt().coerceAtLeast(1) to (height * scale).roundToInt().coerceAtLeast(1)
}

/** The largest power of two that keeps [longEdge] at or above [target] after the division. */
private fun sampleFor(longEdge: Int, target: Int): Int {
    var sample = 1
    while (longEdge / (sample * 2) >= target) sample *= 2
    return sample
}

/**
 * The `inSampleSize` for decoding a [width] x [height] picture of which the part kept has a long edge of [keptEdge]:
 * enough for the part kept to reach [maxEdge], and never so little that the decoded picture passes [DECODE_PIXEL_BUDGET]
 * (a tight crop of a very large photo would otherwise decode all of it at full size).
 */
internal fun decodeSampleSize(width: Int, height: Int, keptEdge: Int, maxEdge: Int): Int {
    var sample = sampleFor(keptEdge, maxEdge)
    while (sample < MAX_SAMPLE && decodedPixels(width, height, sample) > DECODE_PIXEL_BUDGET) sample *= 2
    return sample
}

private fun decodedPixels(width: Int, height: Int, sample: Int): Long =
    ((width + sample - 1) / sample).toLong() * ((height + sample - 1) / sample)

private fun Float.unit(): Float = if (isNaN()) 0f else coerceIn(0f, 1f)

/** The crop as pixel edges `[left, top, right, bottom]` inside [w] x [h], at least 1 px each way. */
private fun cropBox(crop: CropRect?, w: Int, h: Int): IntArray {
    if (crop == null) return intArrayOf(0, 0, w, h)
    val left = (crop.left.unit() * w).roundToInt().coerceIn(0, w - 1)
    val top = (crop.top.unit() * h).roundToInt().coerceIn(0, h - 1)
    val right = (crop.right.unit() * w).roundToInt().coerceIn(left + 1, w)
    val bottom = (crop.bottom.unit() * h).roundToInt().coerceIn(top + 1, h)
    return intArrayOf(left, top, right, bottom)
}

private fun readOrientation(file: File): Int = try {
    file.inputStream().use { ExifInterface(it) }.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
} catch (_: Exception) {
    ExifInterface.ORIENTATION_NORMAL
}
