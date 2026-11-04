package dev.omni.pilot.media

import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import okio.Source
import okio.Timeout
import okio.buffer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class PdfFileTest {
    private lateinit var dir: File

    @Before fun makeDir() { dir = Files.createTempDirectory("pdf-view-test").toFile() }
    @After fun removeDir() { dir.deleteRecursively() }

    private class Server(val answer: (okhttp3.Request, okhttp3.Call) -> Response) {
        @Volatile var lastCall: okhttp3.Call? = null
        val client: OkHttpClient = OkHttpClient.Builder().addInterceptor(Interceptor { chain ->
            lastCall = chain.call()
            answer(chain.request(), chain.call())
        }).build()
    }

    private fun okhttp3.Request.reply(code: Int, body: ResponseBody): Response =
        Response.Builder().request(this).protocol(Protocol.HTTP_1_1).code(code).message("m").body(body).build()

    private fun chunked(source: Source) = object : ResponseBody() {
        override fun contentType() = "application/pdf".toMediaType()
        override fun contentLength() = -1L
        override fun source() = source.buffer()
    }

    @Test
    fun `a 2 KB body is written to a new file in the directory and returned`() = runBlocking {
        val bytes = ByteArray(2048) { it.toByte() }
        val server = Server { request, _ -> request.reply(200, bytes.toResponseBody("application/pdf".toMediaType())) }
        val file = PdfFile(server.client, dir).fetch("https://x/a.pdf")
        assertNotNull(file)
        assertEquals(dir.canonicalFile, file!!.parentFile!!.canonicalFile)
        assertTrue(bytes.contentEquals(file.readBytes()))
    }

    @Test
    fun `an 11 MiB chunked body without a length gives null, leaves no file and reads one buffer past the limit at most`() = runBlocking {
        val total = 11L * 1024 * 1024
        val read = AtomicInteger()
        val server = Server { request, _ ->
            request.reply(200, chunked(object : Source {
                var left = total
                override fun read(sink: Buffer, byteCount: Long): Long {
                    if (left == 0L) return -1
                    val n = minOf(byteCount, left, 8192L)
                    sink.write(ByteArray(n.toInt()))
                    left -= n
                    read.addAndGet(n.toInt())
                    return n
                }
                override fun timeout() = Timeout.NONE
                override fun close() {}
            }))
        }
        assertNull(PdfFile(server.client, dir).fetch("https://x/a.pdf"))
        assertEquals(0, dir.listFiles()!!.size)
        assertTrue("read ${read.get()}", read.get() <= 10_485_760 + 8192)
        assertTrue(read.get() > 10_485_760)
        assertTrue(server.lastCall!!.isCanceled())
    }

    @Test
    fun `a 403 gives null and no file`() = runBlocking {
        val server = Server { request, _ -> request.reply(403, ByteArray(10).toResponseBody("application/pdf".toMediaType())) }
        assertNull(PdfFile(server.client, dir).fetch("https://x/a.pdf"))
        assertEquals(0, dir.listFiles()!!.size)
    }

    @Test
    fun `cancelling during a slow chunked body leaves the directory empty and the job cancelled`() = runBlocking {
        val reading = CountDownLatch(1)
        val server = Server { request, call ->
            request.reply(200, chunked(object : Source {
                override fun read(sink: Buffer, byteCount: Long): Long {
                    if (call.isCanceled()) throw IOException("Canceled")
                    Thread.sleep(10)
                    sink.write(ByteArray(1024))
                    reading.countDown()
                    return 1024
                }
                override fun timeout() = Timeout.NONE
                override fun close() {}
            }))
        }
        val job = launch(Dispatchers.Default) { PdfFile(server.client, dir).fetch("https://x/a.pdf") }
        assertTrue(reading.await(5, TimeUnit.SECONDS))
        job.cancelAndJoin()
        assertTrue(job.isCancelled)
        assertEquals(0, dir.listFiles()!!.size)
    }

    @Test
    fun `sweep empties the directory`() {
        File(dir, "a.pdf").writeBytes(ByteArray(3))
        File(dir, "b.pdf").writeBytes(ByteArray(3))
        PdfFile(OkHttpClient(), dir).sweep()
        assertEquals(0, dir.listFiles()!!.size)
    }
}
