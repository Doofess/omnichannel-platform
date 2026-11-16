package dev.omni.pilot.upload

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import java.io.File
import java.nio.file.Files
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

class MediaUploaderTest {
    private val server = MockWebServer()
    private val fake = FakeApi()
    private lateinit var dir: File
    private val reserved = AtomicInteger()
    private var uploadUrl = ""
    private var smallUrl: String? = null
    private var reservation: Answer? = null
    private val role = ActingRole.trainer

    @Before fun start() {
        dir = Files.createTempDirectory("uploader").toFile()
        server.start()
        uploadUrl = server.url("/storage/v1/object/upload/sign/media/a?token=t").toString()
        fake.on("POST", "/branches/b1/media-uploads") {
            val n = reserved.incrementAndGet()
            val small = smallUrl?.let { ",\"small\":{\"media_id\":\"s$n\",\"upload_url\":\"$it\",\"expires_at\":\"2026-11-04T10:15:00.000Z\"}" } ?: ""
            reservation ?: Answer.ok("{\"media_id\":\"m$n\",\"upload_url\":\"$uploadUrl\",\"expires_at\":\"2026-11-04T10:15:00.000Z\"$small}")
        }
    }

    @After fun stop() {
        server.close()
        dir.deleteRecursively()
    }

    private fun file(name: String, bytes: ByteArray = ByteArray(3000) { (it * 7).toByte() }, purpose: String = "staff_photo"): PreparedFile {
        val f = File(dir, name).also { it.writeBytes(bytes) }
        return PreparedFile(f, "image/jpeg", f.length(), purpose)
    }

    private fun uploader() = MediaUploader(fake.api, storageClient(), "b1")
    private fun ok() = MockResponse.Builder().code(200).build()

    @Test
    fun `the file goes up streamed with its content type and no credentials`() = runBlocking {
        server.enqueue(ok())
        val bytes = ByteArray(5000) { (it % 251).toByte() }
        val id = uploader().upload(role, file("a.jpg", bytes))
        assertEquals("m1", id)
        val reserve = fake.requestsTo("POST", "/branches/b1/media-uploads").single()
        assertTrue(reserve.body, reserve.body.contains("\"purpose\":\"staff_photo\""))
        assertTrue(reserve.body, reserve.body.contains("\"content_type\":\"image/jpeg\""))
        assertTrue(reserve.body, reserve.body.contains("\"byte_size\":5000"))
        assertTrue(reserve.headers["idempotency-key"]!!.length >= 16)
        val put = server.takeRequest()
        assertEquals("PUT", put.method)
        assertNull(put.headers["authorization"])
        assertNull(put.headers["cookie"])
        assertNull(put.headers["x-acting-role"])
        assertEquals("image/jpeg", put.headers["content-type"])
        assertArrayEquals(bytes, put.body!!.toByteArray())
        assertEquals("/storage/v1/object/upload/sign/media/a?token=t", put.target)
    }

    private fun withSmall(name: String, main: ByteArray = ByteArray(3000) { (it * 7).toByte() }, small: ByteArray = ByteArray(700) { (it * 3).toByte() }): PreparedFile {
        val s = File(dir, "small-$name").also { it.writeBytes(small) }
        return file(name, main).copy(small = PreparedFile(s, "image/jpeg", s.length(), "staff_photo"))
    }

    @Test
    fun `a photo with a small reserves once and PUTs the small, then the photo`() = runBlocking {
        smallUrl = server.url("/storage/v1/object/upload/sign/media/s?token=t").toString()
        server.enqueue(ok())
        server.enqueue(ok())
        val main = ByteArray(5000) { (it % 251).toByte() }
        val small = ByteArray(900) { (it % 13).toByte() }
        val id = uploader().upload(role, withSmall("a.jpg", main, small))
        assertEquals("m1", id)
        val reserve = fake.requestsTo("POST", "/branches/b1/media-uploads").single()
        assertTrue(reserve.body, reserve.body.contains("\"small\":{"))
        assertTrue(reserve.body, reserve.body.contains("\"byte_size\":900"))
        val first = server.takeRequest()
        val second = server.takeRequest()
        assertEquals("/storage/v1/object/upload/sign/media/s?token=t", first.target)
        assertArrayEquals(small, first.body!!.toByteArray())
        assertEquals("/storage/v1/object/upload/sign/media/a?token=t", second.target)
        assertArrayEquals(main, second.body!!.toByteArray())
    }

    @Test
    fun `a refused small URL makes no PUT at all`() = runBlocking {
        // A link on the server that answers, but not a signed-upload path: only the link check can keep the count at 0.
        smallUrl = server.url("/storage/v1/object/public/media/s?token=t").toString()
        server.enqueue(ok())
        server.enqueue(ok())
        try {
            uploader().upload(role, withSmall("a.jpg"))
            fail("expected UploadFailed")
        } catch (_: UploadFailed) {
        }
        assertEquals(0, server.requestCount)
    }

    @Test
    fun `a failed small PUT is UploadFailed and the photo is not sent`() = runBlocking {
        smallUrl = server.url("/storage/v1/object/upload/sign/media/s?token=t").toString()
        server.enqueue(MockResponse.Builder().code(500).build())
        server.enqueue(ok())
        try {
            uploader().upload(role, withSmall("a.jpg"))
            fail("expected UploadFailed")
        } catch (_: UploadFailed) {
        }
        assertEquals(1, server.requestCount)
    }

    @Test
    fun `each upload reserves with a fresh key`() = runBlocking {
        server.enqueue(ok())
        server.enqueue(ok())
        val u = uploader()
        u.upload(role, file("a.jpg"))
        u.upload(role, file("b.jpg"))
        val keys = fake.requestsTo("POST", "/branches/b1/media-uploads").map { it.headers["idempotency-key"] }
        assertEquals(2, keys.toSet().size)
    }

    @Test
    fun `a redirect is an upload failure and is not followed`() = runBlocking {
        server.enqueue(MockResponse.Builder().code(302).addHeader("Location", server.url("/elsewhere").toString()).build())
        server.enqueue(ok())
        try {
            uploader().upload(role, file("a.jpg"))
            fail("expected UploadFailed")
        } catch (_: UploadFailed) {
        }
        assertEquals(1, server.requestCount)
    }

    @Test
    fun `a non-2xx answer is an upload failure`() = runBlocking {
        server.enqueue(MockResponse.Builder().code(403).build())
        try {
            uploader().upload(role, file("a.jpg"))
            fail("expected UploadFailed")
        } catch (_: UploadFailed) {
        }
    }

    @Test
    fun `a dropped connection is an upload failure`() = runBlocking {
        server.close()
        try {
            uploader().upload(role, file("a.jpg"))
            fail("expected UploadFailed")
        } catch (_: UploadFailed) {
        }
    }

    @Test
    fun `a refused URL makes no PUT`() = runBlocking {
        uploadUrl = "http://evil.example/storage/v1/object/upload/sign/media/a?token=t"
        try {
            uploader().upload(role, file("a.jpg"))
            fail("expected UploadFailed")
        } catch (_: UploadFailed) {
        }
        assertEquals(0, server.requestCount)
    }

    @Test
    fun `a failed reservation throws the API problem and makes no PUT`() = runBlocking {
        reservation = Answer.problem(403, "FORBIDDEN")
        try {
            uploader().upload(role, file("a.jpg"))
            fail("expected ApiProblem")
        } catch (e: ApiProblem) {
            assertEquals("FORBIDDEN", e.code)
        }
        assertEquals(0, server.requestCount)
    }

    @Test
    fun `a batch retried after a failure reserves only the file that did not go up`() = runBlocking {
        val a = file("a.jpg")
        val b = file("b.jpg", purpose = "staff_background")
        server.enqueue(ok())
        server.enqueue(MockResponse.Builder().code(500).build())
        val batch = UploadBatch(uploader())
        try {
            batch.ensure(role, listOf(a, b))
            fail("expected UploadFailed")
        } catch (_: UploadFailed) {
        }
        assertEquals(2, reserved.get())
        server.enqueue(ok())
        val ids = batch.ensure(role, listOf(a, b))
        assertEquals(3, reserved.get())
        assertEquals(listOf("m1", "m3"), ids)
        // Everything is done: a third call reserves nothing.
        assertEquals(ids, batch.ensure(role, listOf(a, b)))
        assertEquals(3, reserved.get())
    }

    @Test
    fun `a forgotten file is uploaded again`() = runBlocking {
        val a = file("a.jpg")
        server.enqueue(ok())
        server.enqueue(ok())
        val batch = UploadBatch(uploader())
        batch.ensure(role, listOf(a))
        batch.forget(a)
        assertEquals(listOf("m2"), batch.ensure(role, listOf(a)))
    }

    @Test
    fun `a batch uploads one file at a time in order`() = runBlocking {
        val files = listOf(file("a.jpg", ByteArray(10) { 1 }), file("b.jpg", ByteArray(20) { 2 }), file("c.jpg", ByteArray(30) { 3 }))
        repeat(3) { server.enqueue(ok()) }
        UploadBatch(uploader()).ensure(role, files)
        assertEquals(listOf(10, 20, 30), (1..3).map { server.takeRequest().body!!.size })
    }
}
