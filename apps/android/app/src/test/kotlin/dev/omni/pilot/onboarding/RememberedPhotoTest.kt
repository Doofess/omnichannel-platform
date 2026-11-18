package dev.omni.pilot.onboarding

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import javax.imageio.ImageIO
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import okhttp3.Call
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import okio.Source
import okio.Timeout
import okio.buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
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
class RememberedPhotoTest {
    private fun png(width: Int, height: Int, transparent: Boolean = false): ByteArray {
        val image = BufferedImage(width, height, if (transparent) BufferedImage.TYPE_INT_ARGB else BufferedImage.TYPE_INT_RGB)
        for (y in 0 until height) for (x in 0 until width) {
            image.setRGB(x, y, if (transparent) 0x00000000 else 0x2266CC)
        }
        return ByteArrayOutputStream().also { ImageIO.write(image, "png", it) }.toByteArray()
    }

    private fun Request.reply(code: Int, body: ResponseBody): Response =
        Response.Builder().request(this).protocol(Protocol.HTTP_1_1).code(code).message("m").body(body).build()

    private fun cardJson(photo: String?): String =
        """{"data":{"card":{"staff_id":"s1","display_name":"Dana","roles":["trainer"],"bio":null,"photo":${photo ?: "null"},""" +
            """"background":null,"certificates":[],"social_links":[],"phone":null,"version":1}},"request_id":"r"}"""

    private fun photoJson(url: String, smallUrl: String? = null): String =
        """{"media_id":"m1","url":"$url","expires_at":"2030-01-01T00:00:00Z","content_type":"image/png","byte_size":1000""" +
            (if (smallUrl != null) ""","small_url":"$smallUrl"}""" else "}")

    /** One client answers both hosts: api.test is the API (the card), img.test is the credential-free storage. */
    private class World(val card: (Request) -> Response, val image: (Request, Call) -> Response) {
        val imagePaths = CopyOnWriteArrayList<String>()
        @Volatile var lastImageCall: Call? = null
        val client: OkHttpClient = OkHttpClient.Builder().addInterceptor(Interceptor { chain ->
            val request = chain.request()
            if (request.url.host == "api.test") {
                card(request)
            } else {
                imagePaths += request.url.encodedPath
                lastImageCall = chain.call()
                image(request, chain.call())
            }
        }).build()
        val source = ApiRememberedPhotoSource(
            ApiClient(baseUrl = "https://api.test/", client = client, tokens = { "jwt-1" }, newKey = { "k".repeat(32) }),
            client,
        )
    }

    private fun world(
        photo: String?,
        cardCode: Int = 200,
        image: (Request, Call) -> Response = { request, _ -> request.reply(404, "".toResponseBody()) },
    ) = World(
        card = { it.reply(cardCode, cardJson(photo).toResponseBody("application/json".toMediaType())) },
        image = image,
    )

    private fun pngServer(bytes: ByteArray, code: Int = 200): (Request, Call) -> Response =
        { request, _ -> request.reply(code, bytes.toResponseBody("image/png".toMediaType())) }

    private fun fetch(w: World) = runBlocking { w.source.fetch("b1", ActingRole.trainer) }

    private fun decode(answer: PhotoAnswer): Bitmap {
        assertTrue("expected Found but was $answer", answer is PhotoAnswer.Found)
        val bytes = (answer as PhotoAnswer.Found).jpeg
        // JPEG magic: FF D8 FF.
        assertEquals(0xFF.toByte(), bytes[0])
        assertEquals(0xD8.toByte(), bytes[1])
        assertEquals(0xFF.toByte(), bytes[2])
        val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        assertNotNull(bitmap)
        return bitmap!!
    }

    @Test
    fun `a card without a photo gives None and downloads nothing`() {
        val w = world(photo = null)
        assertEquals(PhotoAnswer.None, fetch(w))
        assertTrue(w.imagePaths.isEmpty())
    }

    @Test
    fun `a 1000 by 500 png becomes a 256 by 128 jpeg`() {
        val bitmap = decode(fetch(world(photoJson("https://img.test/full"), image = pngServer(png(1000, 500)))))
        assertEquals(256, bitmap.width)
        assertEquals(128, bitmap.height)
    }

    @Test
    fun `small_url is preferred over url`() {
        val w = world(photoJson("https://img.test/full", "https://img.test/small"), image = pngServer(png(300, 300)))
        decode(fetch(w))
        assertEquals(listOf("/small"), w.imagePaths.toList())
    }

    @Test
    fun `url is used when there is no small_url`() {
        val w = world(photoJson("https://img.test/full"), image = pngServer(png(300, 300)))
        decode(fetch(w))
        assertEquals(listOf("/full"), w.imagePaths.toList())
    }

    @Test
    fun `a photo of at most 256 px keeps its size`() {
        val bitmap = decode(fetch(world(photoJson("https://img.test/full"), image = pngServer(png(100, 80)))))
        assertEquals(100, bitmap.width)
        assertEquals(80, bitmap.height)
    }

    @Test
    fun `a transparent png becomes a jpeg with a white pixel, not black`() {
        val bitmap = decode(fetch(world(photoJson("https://img.test/full"), image = pngServer(png(64, 64, transparent = true)))))
        val pixel = bitmap.getPixel(32, 32)
        val r = (pixel shr 16) and 0xFF
        val g = (pixel shr 8) and 0xFF
        val b = pixel and 0xFF
        assertTrue("pixel was r=$r g=$g b=$b", r > 240 && g > 240 && b > 240)
    }

    @Test
    fun `a 403 on the image gives Failed`() {
        assertEquals(PhotoAnswer.Failed, fetch(world(photoJson("https://img.test/full"), image = pngServer(png(64, 64), code = 403))))
    }

    @Test
    fun `corrupt image bytes give Failed`() {
        val corrupt = ByteArray(2_000) { (it * 31).toByte() }
        assertEquals(PhotoAnswer.Failed, fetch(world(photoJson("https://img.test/full"), image = pngServer(corrupt))))
    }

    @Test
    fun `a failing card request gives Failed and downloads nothing`() {
        val w = world(photoJson("https://img.test/full"), cardCode = 500, image = pngServer(png(64, 64)))
        assertEquals(PhotoAnswer.Failed, fetch(w))
        assertTrue(w.imagePaths.isEmpty())
    }

    @Test
    fun `a chunked 11 MiB body gives Failed and the call is cancelled`() {
        val total = 11L * 1024 * 1024
        val w = world(photoJson("https://img.test/full"), image = { request, _ ->
            val source = object : Source {
                var left = total
                override fun read(sink: Buffer, byteCount: Long): Long {
                    if (left == 0L) return -1
                    val n = minOf(byteCount, left, 8192L)
                    sink.write(ByteArray(n.toInt()))
                    left -= n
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
        })
        assertEquals(PhotoAnswer.Failed, fetch(w))
        assertTrue(w.lastImageCall!!.isCanceled())
    }

    @Test
    fun `cancelling the fetch while the download is in flight throws CancellationException`() = runBlocking {
        val started = CountDownLatch(1)
        val cancelled = CountDownLatch(1)
        val w = world(photoJson("https://img.test/full"), image = { _, call ->
            started.countDown()
            val deadline = System.nanoTime() + 3_000_000_000L
            while (!call.isCanceled() && System.nanoTime() < deadline) Thread.sleep(10)
            if (call.isCanceled()) cancelled.countDown()
            throw IOException("stopped")
        })
        val outcome = AtomicReference<String>()
        val deferred = async(Dispatchers.Default) {
            try {
                outcome.set("returned ${w.source.fetch("b1", ActingRole.trainer)}")
            } catch (e: CancellationException) {
                outcome.set("cancelled")
                throw e
            }
        }
        assertTrue(started.await(5, TimeUnit.SECONDS))
        deferred.cancelAndJoin()
        assertEquals("cancelled", outcome.get())
        assertTrue("the request was left running", cancelled.await(2, TimeUnit.SECONDS))
    }
}
