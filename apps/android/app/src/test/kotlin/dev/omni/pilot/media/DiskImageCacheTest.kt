package dev.omni.pilot.media

import java.io.File
import java.security.MessageDigest
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class DiskImageCacheTest {
    @get:Rule val tmp = TemporaryFolder()

    private val a = "11111111-1111-4111-8111-111111111111"
    private val b = "22222222-2222-4222-8222-222222222222"
    private val c = "33333333-3333-4333-8333-333333333333"
    private val d = "44444444-4444-4444-8444-444444444444"
    private val lettered = "abcdef01-2345-4678-89ab-cdef01234567"
    private val always = { true }

    private val dir get() = File(tmp.root, "images")
    private val tick = AtomicLong(1_000)
    private fun cache(max: Long = 52_428_800L, root: File = dir) =
        DiskImageCache(root, max, Dispatchers.IO) { tick.incrementAndGet() }

    private fun bytes(n: Int, seed: Int = 1) = ByteArray(n) { (it + seed).toByte() }
    private fun names(root: File = dir) = root.list()?.sorted() ?: emptyList()
    private fun sha(s: String) = MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }

    @Test
    fun `a picture read once is served from disk by a new instance with no request`() = runBlocking {
        cache().put("u1", a, ImageVariant.Full, bytes(50), always)
        // A new instance over the same folder: nothing is held in memory by the cache itself.
        assertArrayEquals(bytes(50), cache().get("u1", a, ImageVariant.Full))
    }

    @Test
    fun `small and full are separate files`() = runBlocking {
        val cache = cache()
        cache.put("u1", a, ImageVariant.Small, bytes(10, 1), always)
        cache.put("u1", a, ImageVariant.Full, bytes(20, 2), always)
        assertEquals(listOf("$a.f", "$a.s", "owner"), names())
        assertArrayEquals(bytes(10, 1), cache.get("u1", a, ImageVariant.Small))
        assertArrayEquals(bytes(20, 2), cache.get("u1", a, ImageVariant.Full))
    }

    @Test
    fun `past the cap the least recently read go first`() = runBlocking {
        val cache = cache(max = 300)
        cache.put("u1", a, ImageVariant.Full, bytes(100), always)
        cache.put("u1", b, ImageVariant.Full, bytes(100), always)
        cache.put("u1", c, ImageVariant.Full, bytes(100), always)
        assertNotNull(cache.get("u1", a, ImageVariant.Full)) // a is now the most recently read; b the least
        cache.put("u1", d, ImageVariant.Full, bytes(100), always)
        assertNull(cache.get("u1", b, ImageVariant.Full))
        assertNotNull(cache.get("u1", a, ImageVariant.Full))
        assertNotNull(cache.get("u1", c, ImageVariant.Full))
        assertNotNull(cache.get("u1", d, ImageVariant.Full))
        val total = dir.listFiles()!!.filter { it.name != "owner" }.sumOf { it.length() }
        assertTrue("total $total", total <= 300)
    }

    @Test
    fun `a picture bigger than the whole cap is not stored`() = runBlocking {
        val cache = cache(max = 100)
        cache.put("u1", a, ImageVariant.Full, bytes(101), always)
        assertNull(cache.get("u1", a, ImageVariant.Full))
        assertTrue(names().none { it.startsWith(a) })
    }

    @Test
    fun `clear erases every file, the owner file included`() = runBlocking {
        val cache = cache()
        cache.put("u1", a, ImageVariant.Small, bytes(10), always)
        cache.put("u1", b, ImageVariant.Full, bytes(10), always)
        File(dir, "$c.s.tmp").writeBytes(bytes(5))
        assertTrue(names().size >= 3)
        cache.wipe()
        assertEquals(emptyList<String>(), names())
        assertNull(cache.get("u1", a, ImageVariant.Small))
    }

    @Test
    fun `another owner wipes the cache before reading`() = runBlocking {
        val cache = cache()
        cache.put("u1", a, ImageVariant.Full, bytes(10), always)
        assertNull(cache.get("u2", a, ImageVariant.Full))
        assertTrue("u1's picture is still on disk: ${names()}", names().none { it.startsWith(a) })
        // And the first owner does not get it back either.
        assertNull(cache.get("u1", a, ImageVariant.Full))
    }

    @Test
    fun `another owner wipes the cache before writing`() = runBlocking {
        val cache = cache()
        cache.put("u1", a, ImageVariant.Full, bytes(10), always)
        cache.put("u2", b, ImageVariant.Full, bytes(10), always)
        assertEquals(listOf("$b.f", "owner"), names())
        assertArrayEquals(bytes(10), cache.get("u2", b, ImageVariant.Full))
    }

    @Test
    fun `pictures without an owner marker are not served`() = runBlocking {
        dir.mkdirs()
        File(dir, "$a.f").writeBytes(bytes(10))
        assertNull(cache().get("u1", a, ImageVariant.Full))
        assertEquals(emptyList<String>(), names())
    }

    @Test
    fun `the owner file holds a hash, never the user id`() = runBlocking {
        cache().put("user-id-123", a, ImageVariant.Full, bytes(10), always)
        val marker = File(dir, "owner").readText()
        assertEquals(sha("user-id-123"), marker)
        assertFalse(marker.contains("user-id-123"))
    }

    @Test
    fun `a media id that is not a UUID is never written`() = runBlocking {
        val cache = cache()
        val bad = listOf(
            "../escape", "..\\escape", "m1", "", lettered.uppercase(), "$a\n", "$a/../x", "$a.f", "${a}0", " $a",
            "11111111-1111-4111-8111-11111111111g", "/etc/passwd",
        )
        // A file a traversing id would reach: outside the cache folder.
        File(tmp.root, "escape.f").writeBytes(bytes(7))
        File(tmp.root, "escape.s").writeBytes(bytes(7))
        for (id in bad) {
            for (v in ImageVariant.entries) {
                cache.put("u1", id, v, bytes(10), always)
                assertNull("read of '$id'", cache.get("u1", id, v))
            }
        }
        assertEquals(emptyList<String>(), names().filter { it != "owner" })
        assertEquals(listOf("escape.f", "escape.s"), tmp.root.list()!!.filter { it != "images" }.sorted())
        assertArrayEquals(bytes(7), File(tmp.root, "escape.f").readBytes())
    }

    @Test
    fun `a put that is no longer current writes nothing`() = runBlocking {
        cache().put("u1", a, ImageVariant.Full, bytes(10)) { false }
        assertEquals(emptyList<String>(), names())
    }

    @Test
    fun `the current check runs inside the lock that the reads and the wipe take`() = runBlocking {
        val cache = cache()
        val inside = CountDownLatch(1)
        val release = CountDownLatch(1)
        val put = async(Dispatchers.IO) {
            cache.put("u1", a, ImageVariant.Full, bytes(10)) {
                inside.countDown()
                release.await(5, TimeUnit.SECONDS)
                true
            }
        }
        assertTrue(inside.await(5, TimeUnit.SECONDS))
        val wipe = async(Dispatchers.IO) { cache.wipe() }
        delay(300)
        // The wipe must wait: if it ran now, the put would write after it, and the picture would outlive the erase.
        assertFalse("wipe ran while the put was deciding", wipe.isCompleted)
        release.countDown()
        put.await()
        wipe.await()
        assertEquals(emptyList<String>(), names())
    }

    @Test
    fun `a leftover temp file is removed and never counted or served`() = runBlocking {
        val cache = cache(max = 150)
        cache.put("u1", b, ImageVariant.Full, bytes(10), always)
        File(dir, "$a.s.tmp").writeBytes(bytes(1_000))
        File(dir, "x.tmp").writeBytes(bytes(1_000))
        assertNull(cache.get("u1", a, ImageVariant.Small))
        cache.put("u1", c, ImageVariant.Full, bytes(100), always)
        assertEquals(listOf("$b.f", "$c.f", "owner"), names())
    }

    @Test
    fun `a put leaves no temp file behind`() = runBlocking {
        val cache = cache()
        cache.put("u1", a, ImageVariant.Full, bytes(10, 1), always)
        cache.put("u1", a, ImageVariant.Full, bytes(12, 2), always)
        assertEquals(listOf("$a.f", "owner"), names())
        assertArrayEquals(bytes(12, 2), cache.get("u1", a, ImageVariant.Full))
    }

    @Test
    fun `remove deletes one picture`() = runBlocking {
        val cache = cache()
        cache.put("u1", a, ImageVariant.Full, bytes(10), always)
        cache.put("u1", a, ImageVariant.Small, bytes(10), always)
        cache.remove("u1", a, ImageVariant.Full)
        assertEquals(listOf("$a.s", "owner"), names())
    }

    @Test
    fun `a folder that cannot be used never throws`() = runBlocking {
        // The cache folder's parent is a regular file, so nothing can be created under it.
        val blocker = File(tmp.root, "blocker").also { it.writeBytes(bytes(1)) }
        val cache = cache(root = File(blocker, "images"))
        cache.put("u1", a, ImageVariant.Full, bytes(10), always)
        assertNull(cache.get("u1", a, ImageVariant.Full))
        cache.remove("u1", a, ImageVariant.Full)
        cache.wipe()
    }

    @Test
    fun `all disk work runs on the injected dispatcher`() = runBlocking {
        val seen = java.util.Collections.synchronizedSet(mutableSetOf<String>())
        val executor = Executors.newSingleThreadExecutor { r -> Thread(r, "disk-only") }
        val recording = object : File(dir.path) {
            private fun note() { seen += Thread.currentThread().name }
            override fun mkdirs(): Boolean { note(); return super.mkdirs() }
            override fun listFiles(): Array<File>? { note(); return super.listFiles() }
            override fun exists(): Boolean { note(); return super.exists() }
            override fun isDirectory(): Boolean { note(); return super.isDirectory() }
        }
        try {
            val cache = DiskImageCache(recording, 52_428_800L, executor.asCoroutineDispatcher()) { tick.incrementAndGet() }
            val callerThread = Thread.currentThread().name
            cache.put("u1", a, ImageVariant.Full, bytes(10)) { seen += Thread.currentThread().name; true }
            cache.get("u1", a, ImageVariant.Full)
            cache.remove("u1", a, ImageVariant.Full)
            cache.wipe()
            assertTrue(seen.isNotEmpty())
            assertEquals(setOf("disk-only"), seen.map { it.substringBefore(" @") }.toSet())
            assertFalse(callerThread == "disk-only")
        } finally {
            executor.shutdownNow()
        }
    }
}
