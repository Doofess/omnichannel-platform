package dev.omni.pilot.media

import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class ImageCacheBindingTest {
    @get:Rule val tmp = TemporaryFolder()

    private val id = "11111111-1111-4111-8111-111111111111"
    private val dir get() = File(tmp.root, "images")
    private fun files() = dir.list()?.sorted() ?: emptyList()

    private suspend fun seed(): RemoteImages {
        val disk = DiskImageCache(dir, io = Dispatchers.IO)
        disk.put("u1", id, ImageVariant.Full, ByteArray(10), { true })
        return RemoteImages(OkHttpClient(), disk = disk, owner = { "u1" })
    }

    private suspend fun waitFor(what: String, check: () -> Boolean) {
        val until = System.nanoTime() + 5_000_000_000L
        while (!check() && System.nanoTime() < until) delay(20)
        assertTrue(what, check())
    }

    @Test
    fun `a session the kit ends clears the pictures`() = runBlocking {
        val images = seed()
        assertEquals(listOf("$id.f", "owner"), files())
        val ended = MutableStateFlow(false)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            clearPicturesOnSessionEnd(ended, images, scope)
            delay(200)
            assertEquals("nothing ended yet", listOf("$id.f", "owner"), files())
            ended.value = true
            waitFor("the pictures are still on disk: ${files()}") { files().isEmpty() }
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun `a session that was already over when the app started clears the pictures`() = runBlocking {
        val images = seed()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            clearPicturesOnSessionEnd(MutableStateFlow(true), images, scope)
            waitFor("the pictures are still on disk: ${files()}") { files().isEmpty() }
        } finally {
            scope.cancel()
        }
    }
}
