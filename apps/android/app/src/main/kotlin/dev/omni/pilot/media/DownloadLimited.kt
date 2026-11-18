package dev.omni.pilot.media

import java.io.ByteArrayOutputStream
import java.io.IOException
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response

private const val CHUNK = 8192

/**
 * The body of [url], or null on any failure: a refused answer, a body over [maxBytes], a network error. Enqueued rather
 * than executed so that cancelling the caller cancels the call, which interrupts a blocked connect or read; the body is
 * read on the HTTP client's own thread.
 */
internal suspend fun OkHttpClient.downloadLimited(url: String, maxBytes: Int): ByteArray? = suspendCancellableCoroutine { cont ->
    val call = try {
        newCall(Request.Builder().url(url).build())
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
                        readLimited(body.source(), maxBytes) ?: run { call.cancel(); null }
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
private fun readLimited(source: okio.BufferedSource, maxBytes: Int): ByteArray? {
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
