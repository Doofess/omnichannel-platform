package dev.omni.pilot.media

import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.util.Random
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import javax.imageio.ImageIO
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
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Native graphics: Robolectric's legacy decoder accepts any bytes, so only the real decoder proves a decode. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
class RemoteImagesTest {
    private fun png(width: Int, height: Int, noise: Boolean = false): ByteArray {
        val image = BufferedImage(width, height, BufferedImage.TYPE_INT_RGB)
        val random = Random(7)
        for (y in 0 until height) for (x in 0 until width) {
            image.setRGB(x, y, if (noise) random.nextInt(0xFFFFFF) else 0x2266CC)
        }
        return ByteArrayOutputStream().also { ImageIO.write(image, "png", it) }.toByteArray()
    }

    private class Server(val answer: (okhttp3.Request) -> Response) {
        val requests = AtomicInteger()
        @Volatile var lastCall: okhttp3.Call? = null
        val client: OkHttpClient = OkHttpClient.Builder().addInterceptor(Interceptor { chain ->
            requests.incrementAndGet()
            lastCall = chain.call()
            answer(chain.request())
        }).build()
    }

    private fun okhttp3.Request.reply(code: Int, body: ResponseBody): Response =
        Response.Builder().request(this).protocol(Protocol.HTTP_1_1).code(code).message("m").body(body).build()

    private fun serving(bytes: ByteArray, code: Int = 200) =
        Server { it.reply(code, bytes.toResponseBody("image/png".toMediaType())) }

    private fun images(server: Server, maxBytes: Int = 10_485_760) = RemoteImages(server.client, maxBytes)

    @Test
    fun `decodes a png at full size`() = runBlocking {
        val server = serving(png(512, 256))
        val bitmap = images(server).load("m1", "https://x/1", 512)
        assertNotNull(bitmap)
        assertEquals(512, bitmap!!.width)
        assertEquals(256, bitmap.height)
    }

    @Test
    fun `small and full of one media id are cached apart`() = runBlocking {
        val server = Server { request ->
            val bytes = if (request.url.encodedPath.endsWith("small")) png(480, 240) else png(1600, 800)
            request.reply(200, bytes.toResponseBody("image/png".toMediaType()))
        }
        val images = images(server)
        val small = images.load("m1", ImageVariant.Small, "https://x/small", 132)
        assertEquals(480, small!!.width)
        assertNull(images.cached("m1", ImageVariant.Full, 800))
        val full = images.load("m1", ImageVariant.Full, "https://x/full", 800)
        assertEquals(1600, full!!.width)
        assertEquals(480, images.cached("m1", ImageVariant.Small, 132)!!.width)
        assertEquals(1600, images.cached("m1", ImageVariant.Full, 800)!!.width)
        assertEquals(2, server.requests.get())
    }

    @Test
    fun `corrupt bytes give null`() = runBlocking {
        val server = serving(ByteArray(2_000) { (it * 31).toByte() })
        assertNull(images(server).load("m1", "https://x/1", 512))
    }

    @Test
    fun `the cache is keyed by media id, not by url`() = runBlocking {
        val server = serving(png(512, 256))
        val loader = images(server)
        assertNotNull(loader.load("m1", "https://x/a", 64))
        assertNotNull(loader.load("m1", "https://x/b", 64))
        assertEquals(1, server.requests.get())
    }

    @Test
    fun `a larger request fetches again and a smaller one is then served from the cache`() = runBlocking {
        val server = serving(png(512, 256))
        val loader = images(server)
        val small = loader.load("m1", "https://x/a", 64)
        assertNotNull(small)
        assertTrue(small!!.width < 512)
        val large = loader.load("m1", "https://x/a", 512)
        assertEquals(512, large!!.width)
        assertEquals(2, server.requests.get())
        assertNotNull(loader.load("m1", "https://x/a", 64))
        assertEquals(2, server.requests.get())
    }

    @Test
    fun `a 400 and a 403 give null and are not cached`() = runBlocking {
        for (code in listOf(400, 403)) {
            val server = serving(png(64, 64), code)
            val loader = images(server)
            assertNull(loader.load("m1", "https://x/a", 64))
            assertNull(loader.load("m1", "https://x/a", 64))
            assertEquals(2, server.requests.get())
        }
    }

    @Test
    fun `a 6 MiB image is accepted`() = runBlocking {
        val bytes = png(1500, 1500, noise = true)
        assertTrue("fixture is ${bytes.size}", bytes.size > 6 * 1024 * 1024)
        val bitmap = images(serving(bytes)).load("big", "https://x/big", 1500)
        assertNotNull(bitmap)
        assertEquals(1500, bitmap!!.width)
    }

    @Test
    fun `an 11 MiB chunked body is cut at the limit`() = runBlocking {
        val total = 11L * 1024 * 1024
        val read = AtomicInteger()
        val server = Server { request ->
            val source = object : Source {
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
            }
            val body = object : ResponseBody() {
                override fun contentType() = "image/png".toMediaType()
                override fun contentLength() = -1L
                override fun source() = source.buffer()
            }
            request.reply(200, body)
        }
        assertNull(RemoteImages(server.client).load("m1", "https://x/a", 512))
        assertTrue("read ${read.get()}", read.get() <= 10_485_760 + 3 * 8192)
        assertTrue(read.get() > 10_485_760)
        // The call is cancelled before the response is closed, so the transport never drains the rest of the body.
        assertTrue(server.lastCall!!.isCanceled())
    }

    @Test
    fun `leaving the load cancels the request in flight`() = runBlocking {
        val started = CountDownLatch(1)
        val cancelled = CountDownLatch(1)
        val client = OkHttpClient.Builder().addInterceptor(Interceptor { chain ->
            started.countDown()
            val deadline = System.nanoTime() + 3_000_000_000L
            while (!chain.call().isCanceled() && System.nanoTime() < deadline) Thread.sleep(10)
            if (chain.call().isCanceled()) cancelled.countDown()
            throw java.io.IOException("stopped")
        }).build()
        val job = launch(Dispatchers.Default) { RemoteImages(client).load("m1", "https://x/a", 64) }
        assertTrue(started.await(5, TimeUnit.SECONDS))
        job.cancelAndJoin()
        assertTrue("the request was left running", cancelled.await(1, TimeUnit.SECONDS))
    }

    @Test
    fun `clear empties the cache`() = runBlocking {
        val server = serving(png(64, 64))
        val loader = images(server)
        assertNotNull(loader.load("m1", "https://x/a", 64))
        loader.clear()
        assertNotNull(loader.load("m1", "https://x/a", 64))
        assertEquals(2, server.requests.get())
    }

    @Test
    fun `a load answered after clear returns its result but is not cached`() = runBlocking {
        val bytes = png(64, 64)
        lateinit var loader: RemoteImages
        val server = Server { request ->
            runBlocking { loader.clear() }
            request.reply(200, bytes.toResponseBody("image/png".toMediaType()))
        }
        loader = RemoteImages(server.client)
        assertNotNull(loader.load("m1", "https://x/a", 64))
        assertNotNull(loader.load("m1", "https://x/a", 64))
        assertEquals(2, server.requests.get())
    }

    @Test
    fun `sample size keeps the target and the caps`() {
        assertEquals(8, sampleSize(512, 512, 64))
        assertEquals(1, sampleSize(512, 512, 512))
        assertEquals(1, sampleSize(512, 256, 512))
        assertEquals(4, sampleSize(12000, 9000, 4000))
    }
}
