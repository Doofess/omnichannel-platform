package dev.omni.pilot.media

import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.atomic.AtomicInteger
import javax.imageio.ImageIO
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.imageOwner
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The picture loader with a disk cache: memory, then disk, then the network (D430). */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
class RemoteImagesDiskTest {
    @get:Rule val tmp = TemporaryFolder()

    private val id = "11111111-1111-4111-8111-111111111111"
    private val dir get() = File(tmp.root, "images")
    private val picture: ByteArray = ByteArrayOutputStream().also {
        ImageIO.write(BufferedImage(64, 32, BufferedImage.TYPE_INT_RGB), "png", it)
    }.toByteArray()
    private val garbage = ByteArray(2_000) { (it * 31).toByte() }

    private class Server(val body: () -> ByteArray, val before: () -> Unit = {}) {
        val requests = AtomicInteger()
        val client: OkHttpClient = OkHttpClient.Builder().addInterceptor(Interceptor { chain ->
            requests.incrementAndGet()
            before()
            Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(200).message("m")
                .body(body().toResponseBody("image/png".toMediaType())).build()
        }).build()
    }

    private fun loader(server: Server, owner: () -> String? = { "u1" }, root: File = dir) =
        RemoteImages(server.client, disk = DiskImageCache(root, io = Dispatchers.IO), owner = owner)

    private fun files() = dir.list()?.sorted() ?: emptyList()

    @Test
    fun `a picture read once is served from disk by a new instance with no request`() = runBlocking {
        val server = Server({ picture })
        assertNotNull(loader(server).load(id, ImageVariant.Full, "https://x/a", 64))
        assertEquals(listOf("$id.f", "owner"), files())
        // A new instance has an empty memory cache: the picture must come from the disk.
        assertNotNull(loader(server).load(id, ImageVariant.Full, "https://x/other-link", 64))
        assertEquals(1, server.requests.get())
    }

    @Test
    fun `small and full of one picture are stored apart`() = runBlocking {
        val server = Server({ picture })
        val images = loader(server)
        images.load(id, ImageVariant.Small, "https://x/s", 64)
        images.load(id, ImageVariant.Full, "https://x/f", 64)
        assertEquals(listOf("$id.f", "$id.s", "owner"), files())
        assertEquals(2, server.requests.get())
    }

    @Test
    fun `with no signed-in owner nothing is read from or written to disk`() = runBlocking {
        // A file from an earlier owner is there; with nobody signed in it is neither served nor touched.
        val seeded = DiskImageCache(dir, io = Dispatchers.IO)
        seeded.put("u1", id, ImageVariant.Full, picture) { true }
        val before = files()
        val server = Server({ picture })
        assertNotNull(loader(server, owner = { null }).load(id, ImageVariant.Full, "https://x/a", 64))
        assertEquals(1, server.requests.get())
        assertEquals(before, files())
        assertArrayEquals(picture, File(dir, "$id.f").readBytes())
        // And a picture loaded with nobody signed in is not written into a folder that does not exist yet.
        val other = File(tmp.root, "other")
        assertNotNull(loader(Server({ picture }), owner = { null }, root = other).load(id, ImageVariant.Small, "https://x/a", 64))
        assertTrue(!other.exists())
    }

    @Test
    fun `an empty owner leaves the folder as it is`() = runBlocking {
        // Right after sign-in the session's user id is the empty string until the real one arrives: nothing is wiped meanwhile.
        DiskImageCache(dir, io = Dispatchers.IO).put("u1", id, ImageVariant.Full, picture) { true }
        val before = files()
        val server = Server({ picture })
        val owner = { imageOwner(SessionStatus.Authenticated("")) }
        assertNull(owner())
        assertNotNull(loader(server, owner = owner).load(id, ImageVariant.Full, "https://x/a", 64))
        assertEquals(before, files())
        assertArrayEquals(picture, File(dir, "$id.f").readBytes())
    }

    @Test
    fun `the same user's files are read once the id arrives`() = runBlocking {
        DiskImageCache(dir, io = Dispatchers.IO).put("u1", id, ImageVariant.Full, picture) { true }
        val server = Server({ picture })
        var status: SessionStatus = SessionStatus.Authenticated("")
        val owner = { imageOwner(status) }
        assertNotNull(loader(server, owner = owner).load(id, ImageVariant.Full, "https://x/a", 64))
        assertEquals(1, server.requests.get())
        status = SessionStatus.Authenticated("u1")
        // A new loader has no memory cache: the picture the first user left is on disk and is served from there.
        assertNotNull(loader(server, owner = owner).load(id, ImageVariant.Full, "https://x/other", 64))
        assertEquals(1, server.requests.get())
    }

    @Test
    fun `a download that finishes after clear writes nothing to disk`() = runBlocking {
        lateinit var images: RemoteImages
        val server = Server({ picture }, before = { runBlocking { images.clear() } })
        images = loader(server)
        assertNotNull(images.load(id, ImageVariant.Full, "https://x/a", 64))
        assertEquals(emptyList<String>(), files())
    }

    @Test
    fun `a download that finishes after the owner changed writes nothing to disk`() = runBlocking {
        var who: String? = "u1"
        val server = Server({ picture }, before = { who = "u2" })
        assertNotNull(loader(server, owner = { who }).load(id, ImageVariant.Full, "https://x/a", 64))
        assertEquals(emptyList<String>(), files())
    }

    @Test
    fun `another owner does not get the pictures of the first`() = runBlocking {
        val server = Server({ picture })
        loader(server, owner = { "u1" }).load(id, ImageVariant.Full, "https://x/a", 64)
        assertNotNull(loader(server, owner = { "u2" }).load(id, ImageVariant.Full, "https://x/a", 64))
        assertEquals(2, server.requests.get())
    }

    @Test
    fun `a corrupt file gives a fresh download and is replaced`() = runBlocking {
        DiskImageCache(dir, io = Dispatchers.IO).put("u1", id, ImageVariant.Full, garbage) { true }
        val server = Server({ picture })
        assertNotNull(loader(server).load(id, ImageVariant.Full, "https://x/a", 64))
        assertEquals(1, server.requests.get())
        assertArrayEquals(picture, File(dir, "$id.f").readBytes())
    }

    @Test
    fun `a corrupt file is deleted even when the download after it fails`() = runBlocking {
        DiskImageCache(dir, io = Dispatchers.IO).put("u1", id, ImageVariant.Full, garbage) { true }
        assertNull(loader(Server({ garbage })).load(id, ImageVariant.Full, "https://x/a", 64))
        assertEquals(listOf("owner"), files())
    }

    @Test
    fun `bytes that are not a picture are not stored`() = runBlocking {
        val server = Server({ garbage })
        assertNull(loader(server).load(id, ImageVariant.Full, "https://x/a", 64))
        assertEquals(emptyList<String>(), files())
    }

    @Test
    fun `clearing the loader erases memory and disk, the owner file included`() = runBlocking {
        val server = Server({ picture })
        val images = loader(server)
        images.load(id, ImageVariant.Full, "https://x/a", 64)
        images.load("22222222-2222-4222-8222-222222222222", ImageVariant.Small, "https://x/b", 64)
        assertEquals(3, files().size)
        images.clear()
        assertEquals(emptyList<String>(), files())
        assertNull(images.cached(id, ImageVariant.Full, 64))
    }

    @Test
    fun `a file system error does not fail the load`() = runBlocking {
        val blocker = File(tmp.root, "blocker").also { it.writeBytes(byteArrayOf(1)) }
        val server = Server({ picture })
        val bitmap = loader(server, root = File(blocker, "images")).load(id, ImageVariant.Full, "https://x/a", 64)
        assertNotNull(bitmap)
        assertEquals(64, bitmap!!.width)
    }

    @Test
    fun `a media id that is not a UUID is loaded from the network and never touches the disk`() = runBlocking {
        val server = Server({ picture })
        assertNotNull(loader(server).load("../escape", ImageVariant.Full, "https://x/a", 64))
        assertEquals(emptyList<String>(), files().filter { it != "owner" })
        assertTrue(!File(tmp.root, "escape.f").exists())
    }

    // The saved picture's whole bytes (S28) ---------------------------------------------------------------------------

    @Test
    fun `bytes comes from the disk with no request when the picture was kept`() = runBlocking {
        val server = Server({ picture })
        assertNotNull(loader(server).load(id, ImageVariant.Full, "https://x/a", 64))
        assertArrayEquals(picture, loader(server).bytes(id, ImageVariant.Full, "https://x/other-link"))
        assertEquals(1, server.requests.get())
    }

    @Test
    fun `bytes downloads when the disk has nothing and keeps the answer for next time`() = runBlocking {
        val server = Server({ picture })
        assertArrayEquals(picture, loader(server).bytes(id, ImageVariant.Full, "https://x/a"))
        assertEquals(listOf("$id.f", "owner"), files())
        assertArrayEquals(picture, loader(server).bytes(id, ImageVariant.Full, "https://x/a"))
        assertEquals(1, server.requests.get())
    }

    @Test
    fun `bytes drops a corrupt disk file and downloads again`() = runBlocking {
        DiskImageCache(dir, io = Dispatchers.IO).put("u1", id, ImageVariant.Full, garbage) { true }
        val server = Server({ picture })
        assertArrayEquals(picture, loader(server).bytes(id, ImageVariant.Full, "https://x/a"))
        assertEquals(1, server.requests.get())
        assertArrayEquals(picture, File(dir, "$id.f").readBytes())
    }

    @Test
    fun `bytes is null for an answer that is not a picture and stores nothing`() = runBlocking {
        val server = Server({ garbage })
        assertNull(loader(server).bytes(id, ImageVariant.Full, "https://x/a"))
        assertTrue(files().none { it.endsWith(".f") })
    }

    @Test
    fun `bytes is null when the download is over the limit or refused`() = runBlocking {
        val big = RemoteImages(Server({ ByteArray(4_000) }).client, maxBytes = 1_000)
        assertNull(big.bytes(id, ImageVariant.Full, "https://x/a"))
        val refused = OkHttpClient.Builder().addInterceptor(Interceptor { chain ->
            Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(404).message("m")
                .body(ByteArray(0).toResponseBody("image/png".toMediaType())).build()
        }).build()
        assertNull(RemoteImages(refused).bytes(id, ImageVariant.Full, "https://x/a"))
    }

    @Test
    fun `with nobody signed in bytes downloads and writes nothing to disk`() = runBlocking {
        val server = Server({ picture })
        assertArrayEquals(picture, loader(server, owner = { null }).bytes(id, ImageVariant.Full, "https://x/a"))
        assertTrue(!dir.exists())
    }
}
