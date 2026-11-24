package dev.omni.pilot.upload

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.model.UploadBodyContentType
import dev.omni.pilot.api.model.Purpose
import dev.omni.pilot.api.model.UploadBody
import dev.omni.pilot.api.model.UploadBodySmall
import dev.omni.pilot.api.model.UploadBodySmallContentType
import dev.omni.pilot.api.reserveUpload
import java.io.IOException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.Response

/** The bytes did not reach Storage: a refused link, a non-2xx answer (a redirect included) or a failed connection. */
class UploadFailed : Exception()

/**
 * Uploads one prepared file (plan 37b rulings 4 and 7): reserves a signed link with a fresh idempotency key, checks
 * the link, then PUTs the file straight from disk over [storage], which carries no credentials. Reservation problems
 * surface as [dev.omni.pilot.api.ApiProblem]; everything after that is [UploadFailed].
 */
class MediaUploader(
    private val api: ApiClient,
    private val storage: OkHttpClient,
    private val branchId: String,
) {
    /** The `media_id` of the stored file, reserved at [atBranch] (this uploader's own branch when not given). */
    suspend fun upload(role: ActingRole, file: PreparedFile, atBranch: String = branchId): String {
        val body = UploadBody(purpose = purposeOf(file.purpose), content_type = contentTypeOf(file.contentType), byte_size = file.byteSize.toInt(),
            small = file.small?.let { UploadBodySmall(content_type = UploadBodySmallContentType.IMAGE_JPEG, byte_size = it.byteSize.toInt()) },
        )
        // Fresh on every call: a retry never reuses an upload link.
        val reserved = api.reserveUpload(atBranch, role, body, Mutation(newIdempotencyKey()))
        val smallFile = file.small
        val smallReserved = reserved.small
        // A small that was asked for but not reserved, or any refused link, stops everything before the first PUT.
        if (smallFile != null && smallReserved == null) throw UploadFailed()
        if (!isUploadUrl(reserved.upload_url)) throw UploadFailed()
        if (smallFile != null && !isUploadUrl(smallReserved!!.upload_url)) throw UploadFailed()
        // The small goes first: a failed small PUT leaves the photo unsent.
        if (smallFile != null) putFile(smallReserved!!.upload_url, smallFile)
        putFile(reserved.upload_url, file)
        return reserved.media_id
    }

    private suspend fun putFile(url: String, file: PreparedFile) {
        val request = try {
            Request.Builder()
                .url(url)
                .put(file.file.asRequestBody(file.contentType.toMediaType()))
                .build()
        } catch (_: IllegalArgumentException) {
            throw UploadFailed()
        }
        val status = try {
            put(storage.newCall(request))
        } catch (_: IOException) {
            throw UploadFailed()
        }
        if (status !in 200..299) throw UploadFailed()
    }

    /** Runs the call without blocking a thread; cancelling the coroutine cancels the call. The answer is not read. */
    private suspend fun put(call: Call): Int = suspendCancellableCoroutine { cont ->
        cont.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                if (cont.isActive) cont.resumeWithException(e)
            }

            override fun onResponse(call: Call, response: Response) {
                val code = response.use { it.code }
                if (cont.isActive) cont.resume(code)
            }
        })
    }

    private fun purposeOf(wire: String): Purpose = Purpose.entries.firstOrNull { it.name == wire } ?: throw UploadFailed()

    private fun contentTypeOf(mime: String): UploadBodyContentType = when (mime) {
        "image/jpeg" -> UploadBodyContentType.IMAGE_JPEG
        "image/png" -> UploadBodyContentType.IMAGE_PNG
        "application/pdf" -> UploadBodyContentType.APPLICATION_PDF
        else -> throw UploadFailed()
    }
}

/**
 * The uploads of one Save. A file that went up is remembered, so a retry after a failure reserves and sends only what
 * is still missing (a finished upload's `media_id` is reused, plan 37b ruling 4). Not thread-safe: one Save at a time.
 */
class UploadBatch(private val uploader: MediaUploader) {
    private val done = LinkedHashMap<PreparedFile, String>()

    /** The `media_id`s of [files], in order; uploads sequentially and stops at the first failure. [atBranch] reserves them at another branch than the uploader's. */
    suspend fun ensure(role: ActingRole, files: List<PreparedFile>, atBranch: String? = null): List<String> =
        files.map { file -> done[file] ?: (if (atBranch == null) uploader.upload(role, file) else uploader.upload(role, file, atBranch)).also { done[file] = it } }

    /** The file was replaced or removed: a later [ensure] uploads it again. */
    fun forget(file: PreparedFile) {
        done.remove(file)
    }
}
