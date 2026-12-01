package dev.omni.pilot.testing

import android.content.Context
import androidx.core.content.FileProvider
import androidx.test.core.app.ApplicationProvider
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

private object NoCache

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class FileProviderCacheTest {
    @get:Rule val fresh = FreshFileProviderCache()

    private val ctx: Context = ApplicationProvider.getApplicationContext()

    /** Two tests that each get a Uri from the real provider: whichever runs second used to fail, on Linux. */
    private fun uriForCapture(): String {
        assumeTrue("FileProvider refuses backslash paths on Windows", File.separatorChar == '/')
        val file = File(File(ctx.cacheDir, "captures").also { it.mkdirs() }, "a.jpg")
        return FileProvider.getUriForFile(ctx, "${ctx.packageName}.captures", file).lastPathSegment!!
    }

    @Test
    fun `the first test in a process gets a Uri`() {
        assertEquals("a.jpg", uriForCapture())
    }

    @Test
    fun `a later test gets a Uri for its own cache folder`() {
        assertEquals("a.jpg", uriForCapture())
    }

    @Test
    fun `a cache field that has gone fails loudly`() {
        try {
            clearStaticCache(NoCache::class.java, "sCache")
            fail("expected an AssertionError")
        } catch (e: AssertionError) {
            assertTrue(e.message, e.message!!.contains("sCache"))
        }
    }
}
