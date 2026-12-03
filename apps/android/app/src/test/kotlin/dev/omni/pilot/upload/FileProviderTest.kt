package dev.omni.pilot.upload

import android.content.Context
import androidx.core.content.FileProvider
import androidx.test.core.app.ApplicationProvider
import dev.omni.pilot.testing.FreshFileProviderCache
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The capture FileProvider is private to the app and reaches only `cache/captures/` (plan 37b ruling 5). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class FileProviderTest {
    @get:Rule val fresh = FreshFileProviderCache()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val authority = "${ctx.packageName}.captures"

    @Test
    fun `the provider is not exported and grants only temporary Uri permissions`() {
        val info = ctx.packageManager.resolveContentProvider(authority, 0)
        assertNotNull(info)
        assertEquals("androidx.core.content.FileProvider", info!!.name)
        assertFalse(info.exported)
        assertTrue(info.grantUriPermissions)
    }

    @Test
    fun `the paths file shares cache captures and nothing else`() {
        val xml = File("src/main/res/xml/capture_paths.xml").readText()
        assertEquals(listOf("cache-path"), Regex("<(cache-path|files-path|external[a-z-]*|root-path|external-media-path)\\b").findAll(xml).map { it.groupValues[1] }.toList())
        assertTrue(xml, Regex("""<cache-path\s+name="captures"\s+path="captures/"\s*/>""").containsMatchIn(xml))
    }

    // FileProvider joins paths with "/" only, so it refuses every file in Robolectric's backslash paths on Windows.
    @Test
    fun `a capture file gets a Uri and no other cache or app file does`() {
        assumeTrue(File.separatorChar == '/')
        val dir = File(ctx.cacheDir, "captures").also { it.mkdirs() }
        val ok = FileProvider.getUriForFile(ctx, authority, File(dir, "a.jpg"))
        assertEquals(authority, ok.authority)
        for (other in listOf(File(ctx.cacheDir, "a.jpg"), File(ctx.cacheDir, "media-prep/a.jpg"), File(ctx.filesDir, "a.jpg"), File(ctx.cacheDir, "captures/../a.jpg"))) {
            try {
                FileProvider.getUriForFile(ctx, authority, other)
                fail("expected a refusal for $other")
            } catch (_: IllegalArgumentException) {
            }
        }
    }
}
