package dev.omni.pilot.onboarding

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.myCard
import dev.omni.pilot.media.MAX_IMAGE_BYTES
import dev.omni.pilot.media.downloadLimited
import dev.omni.pilot.media.sampleSize
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient

/** What the staff card says about the photo: a small JPEG, no photo, or no answer (keep what is stored). */
sealed interface PhotoAnswer {
    class Found(val jpeg: ByteArray) : PhotoAnswer

    data object None : PhotoAnswer

    data object Failed : PhotoAnswer
}

fun interface RememberedPhotoSource {
    suspend fun fetch(branchId: String, role: ActingRole): PhotoAnswer
}

private const val PHOTO_SIDE = 256
private const val JPEG_QUALITY = 85

/**
 * Reads the signed-in person's own card, downloads the small photo on the credential-free storage client (the signed
 * link needs no bearer) with the same size limit as [dev.omni.pilot.media.RemoteImages], and shrinks it to a JPEG of at
 * most 256 px on the longest side. Anything that goes wrong, cancellation aside, is [PhotoAnswer.Failed].
 */
class ApiRememberedPhotoSource(private val api: ApiClient, private val http: OkHttpClient) : RememberedPhotoSource {
    override suspend fun fetch(branchId: String, role: ActingRole): PhotoAnswer = try {
        val photo = api.myCard(branchId, role).photo
        if (photo == null) {
            PhotoAnswer.None
        } else {
            val bytes = http.downloadLimited(photo.small_url ?: photo.url, MAX_IMAGE_BYTES)
            val jpeg = bytes?.let { withContext(Dispatchers.IO) { shrink(it) } }
            if (jpeg == null) PhotoAnswer.Failed else PhotoAnswer.Found(jpeg)
        }
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        PhotoAnswer.Failed
    } catch (_: OutOfMemoryError) {
        PhotoAnswer.Failed
    }

    private fun shrink(bytes: ByteArray): ByteArray? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        val options = BitmapFactory.Options().apply { inSampleSize = sampleSize(bounds.outWidth, bounds.outHeight, PHOTO_SIDE) }
        val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options) ?: return null
        val longest = maxOf(decoded.width, decoded.height)
        val scaled = if (longest <= PHOTO_SIDE) {
            decoded
        } else {
            val f = PHOTO_SIDE.toFloat() / longest
            Bitmap.createScaledBitmap(decoded, maxOf(1, (decoded.width * f).toInt()), maxOf(1, (decoded.height * f).toInt()), true)
        }
        // JPEG has no transparency: a transparent PNG goes onto white, not black.
        val flat = if (scaled.hasAlpha()) {
            Bitmap.createBitmap(scaled.width, scaled.height, Bitmap.Config.ARGB_8888).also {
                val canvas = Canvas(it)
                canvas.drawColor(Color.WHITE)
                canvas.drawBitmap(scaled, 0f, 0f, null)
            }
        } else {
            scaled
        }
        val out = ByteArrayOutputStream()
        return if (flat.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out)) out.toByteArray() else null
    }
}
