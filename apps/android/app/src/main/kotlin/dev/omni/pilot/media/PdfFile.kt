package dev.omni.pilot.media

import java.io.File
import java.io.IOException
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request

private const val CHUNK = 8192

/**
 * Downloads a PDF certificate into a temp file under [dir] (plan 37 ruling 2). The caller deletes the file when it is
 * done; nothing is saved for the user. A body over [maxBytes] is refused while streaming, whatever `Content-Length` says.
 */
class PdfFile(
    private val http: OkHttpClient,
    private val dir: File,
    private val maxBytes: Long = 10_485_760,
    private val io: CoroutineDispatcher = Dispatchers.IO,
) {
    /**
     * Null on a non-2xx answer, a body over the limit or a network failure, with no file left and the response closed.
     * Cancelling the coroutine cancels the HTTP call, deletes the partial file and rethrows.
     */
    suspend fun fetch(url: String): File? {
        val kept = AtomicReference<File?>()
        try {
            return coroutineScope {
                val call = try {
                    http.newCall(Request.Builder().url(url).build())
                } catch (_: IllegalArgumentException) {
                    return@coroutineScope null
                }
                val work = async(io) { download(call, kept) }
                try {
                    work.await()
                } catch (c: CancellationException) {
                    // The read is blocking: cancelling the call is what makes it stop; then wait for its cleanup.
                    call.cancel()
                    withContext(NonCancellable) { work.join() }
                    throw c
                }
            }
        } catch (c: CancellationException) {
            // The download may have finished just as the caller was cancelled.
            kept.getAndSet(null)?.delete()
            throw c
        }
    }

    /** Deletes every file in [dir]; run at app start for files an earlier run left behind. */
    fun sweep() {
        dir.listFiles()?.forEach { it.delete() }
    }

    private suspend fun download(call: Call, kept: AtomicReference<File?>): File? {
        dir.mkdirs()
        val file = try {
            File.createTempFile("cert", ".pdf", dir)
        } catch (_: IOException) {
            return null
        }
        var done = false
        try {
            call.execute().use { response ->
                val body = response.body
                if (!response.isSuccessful || body.contentLength() > maxBytes) {
                    call.cancel()
                    return null
                }
                file.outputStream().use { out ->
                    val source = body.source()
                    val chunk = ByteArray(CHUNK)
                    var total = 0L
                    while (true) {
                        val n = source.read(chunk)
                        if (n < 0) break
                        total += n
                        if (total > maxBytes) {
                            // Cancelled before the response closes, so the transport never drains the rest of the body.
                            call.cancel()
                            return null
                        }
                        out.write(chunk, 0, n)
                        currentCoroutineContext().ensureActive()
                    }
                }
            }
            kept.set(file)
            done = true
            return file
        } catch (_: IOException) {
            return null
        } finally {
            if (!done) file.delete()
        }
    }
}
