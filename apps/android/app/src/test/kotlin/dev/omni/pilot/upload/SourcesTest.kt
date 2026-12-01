package dev.omni.pilot.upload

import android.content.ActivityNotFoundException
import android.content.Context
import android.net.Uri
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.StateRestorationTester
import androidx.compose.ui.test.runComposeUiTest
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.core.app.ActivityOptionsCompat
import androidx.test.core.app.ApplicationProvider
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.FreshFileProviderCache
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

private class Launch(val requestCode: Int, val contract: ActivityResultContract<*, *>, val input: Any?)

/** An activity-result registry that records launches and lets a test answer them, before or after a state restore. */
private class FakeRegistry : ActivityResultRegistry() {
    val launches = mutableListOf<Launch>()
    var failWith: Exception? = null

    override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?) {
        failWith?.let { throw it }
        launches += Launch(requestCode, contract, input)
    }

    fun lastOf(type: Class<*>): Launch = launches.last { type.isInstance(it.contract) }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
@OptIn(ExperimentalTestApi::class)
class SourcesTest {
    @get:Rule val rule = createComposeRule()

    // The real FileProvider caches the first test's cache folder for the whole JVM; see the rule.
    @get:Rule val fresh = FreshFileProviderCache()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val registry = FakeRegistry()
    private val owner = object : ActivityResultRegistryOwner {
        override val activityResultRegistry: ActivityResultRegistry = registry
    }
    private val captures = File(ctx.cacheDir, "captures")

    /**
     * The real FileProvider where the platform allows it. FileProvider joins paths with "/" only, so on a Windows
     * machine (where Robolectric's cache path has backslashes) it refuses every file; the test then stands in a
     * content Uri of the same authority and path shape, and the provider itself is checked in [FileProviderTest].
     */
    private fun shared(context: Context, file: File): Uri =
        if (File.separatorChar == '/') captureUri(context, file)
        else Uri.parse("content://${context.packageName}.captures/captures/${file.name}")

    private val picked = mutableListOf<Pair<String, Uri>>()
    private var noCamera = 0
    private var slot = "background"
    private var source: PhotoSource? = null

    @After fun clean() {
        captures.deleteRecursively()
    }

    private fun ComposeUiTest.showSource(): StateRestorationTester {
        val tester = StateRestorationTester(this)
        tester.setContent {
            CompositionLocalProvider(LocalActivityResultRegistryOwner provides owner) {
                source = rememberPhotoSource(slot, { s, u -> picked += s to u }, { noCamera++ }, ::shared)
            }
        }
        waitForIdle()
        return tester
    }

    /** Simulates the camera app writing the picture into the file behind the shared Uri. */
    private fun cameraWrites(uri: Uri) {
        File(captures, uri.lastPathSegment!!).writeBytes(byteArrayOf(1, 2, 3))
    }

    @Test
    fun `a capture answered after the activity is recreated still reaches the slot it was taken for`() = runComposeUiTest {
        val tester = showSource()
        source!!.capture()
        val launch = registry.lastOf(ActivityResultContracts.TakePicture::class.java)
        val uri = launch.input as Uri
        assertEquals("${ctx.packageName}.captures", uri.authority)
        cameraWrites(uri)
        assertEquals(1, captures.listFiles()!!.size)
        assertTrue(captures.listFiles()!!.single().name.endsWith(".jpg"))

        // The process is recreated while the camera is open; the new composition asks for a different slot.
        slot = "other"
        tester.emulateSaveAndRestore()
        waitForIdle()
        registry.dispatchResult(launch.requestCode, true)
        waitForIdle()

        assertEquals(1, picked.size)
        assertEquals("background", picked.single().first)
        assertEquals(uri, picked.single().second)
        assertTrue("the picture is kept for preparation", captures.listFiles()!!.single().length() == 3L)
    }

    @Test
    fun `discardCapture deletes the file behind a capture Uri once the caller is done with it`() = runComposeUiTest {
        showSource()
        source!!.capture()
        val launch = registry.lastOf(ActivityResultContracts.TakePicture::class.java)
        val uri = launch.input as Uri
        cameraWrites(uri)
        registry.dispatchResult(launch.requestCode, true)
        waitForIdle()
        assertEquals(1, captures.listFiles()!!.size)
        discardCapture(ctx, picked.single().second)
        assertTrue(captures.listFiles().orEmpty().isEmpty())
        // Discarding twice is harmless.
        discardCapture(ctx, uri)
    }

    @Test
    fun `discardCapture ignores Uris that are not captures and never leaves the captures folder`() {
        captures.mkdirs()
        val keep = File(captures, "keep.jpg").also { it.writeBytes(byteArrayOf(1)) }
        val outside = File(ctx.cacheDir, "outside.jpg").also { it.writeBytes(byteArrayOf(1)) }
        discardCapture(ctx, Uri.parse("content://media/picker/1"))
        discardCapture(ctx, Uri.parse("content://other.authority/captures/keep.jpg"))
        discardCapture(ctx, Uri.parse("content://${ctx.packageName}.captures/captures/..%2Foutside.jpg"))
        assertTrue(keep.exists())
        assertTrue(outside.exists())
        outside.delete()
    }

    @Test
    fun `a cancelled capture deletes its file and picks nothing`() = runComposeUiTest {
        val tester = showSource()
        source!!.capture()
        val launch = registry.lastOf(ActivityResultContracts.TakePicture::class.java)
        cameraWrites(launch.input as Uri)
        registry.dispatchResult(launch.requestCode, false)
        waitForIdle()
        assertTrue(picked.isEmpty())
        assertTrue(captures.listFiles().orEmpty().isEmpty())
    }

    @Test
    fun `a missing camera app calls onNoCamera and leaves no file`() = runComposeUiTest {
        val tester = showSource()
        registry.failWith = ActivityNotFoundException()
        source!!.capture()
        waitForIdle()
        assertEquals(1, noCamera)
        assertTrue(picked.isEmpty())
        assertTrue(captures.listFiles().orEmpty().isEmpty())
    }

    @Test
    fun `a second capture drops the first one's file`() = runComposeUiTest {
        val tester = showSource()
        source!!.capture()
        cameraWrites(registry.lastOf(ActivityResultContracts.TakePicture::class.java).input as Uri)
        source!!.capture()
        assertEquals(2, registry.launches.count { it.contract is ActivityResultContracts.TakePicture })
        assertTrue(captures.listFiles().orEmpty().isEmpty())
    }

    @Test
    fun `the picker answers with the slot of the source`() = runComposeUiTest {
        val tester = showSource()
        source!!.pick()
        val launch = registry.lastOf(ActivityResultContracts.PickVisualMedia::class.java)
        val uri = Uri.parse("content://media/picker/1")
        registry.dispatchResult(launch.requestCode, uri)
        waitForIdle()
        assertEquals(listOf("background" to uri), picked)
        // A cancelled picker answers null and picks nothing.
        source!!.pick()
        registry.dispatchResult(registry.lastOf(ActivityResultContracts.PickVisualMedia::class.java).requestCode, null)
        waitForIdle()
        assertEquals(1, picked.size)
    }

    @Test
    fun `the PDF source opens a PDF document and hands back the chosen Uri`() = runComposeUiTest {
        val got = mutableListOf<Uri>()
        var open: (() -> Unit)? = null
        setContent {
            CompositionLocalProvider(LocalActivityResultRegistryOwner provides owner) {
                open = rememberPdfSource { got += it }
            }
        }
        waitForIdle()
        open!!.invoke()
        val launch = registry.lastOf(ActivityResultContracts.OpenDocument::class.java)
        assertEquals(listOf("application/pdf"), (launch.input as Array<*>).toList())
        val uri = Uri.parse("content://docs/1")
        registry.dispatchResult(launch.requestCode, uri)
        waitForIdle()
        assertEquals(listOf(uri), got)
        open!!.invoke()
        registry.dispatchResult(registry.lastOf(ActivityResultContracts.OpenDocument::class.java).requestCode, null)
        waitForIdle()
        assertEquals(1, got.size)
    }

    private class CountingSource : PhotoSource {
        var picks = 0
        var captures = 0
        override fun pick() { picks++ }
        override fun capture() { captures++ }
    }

    @Test
    fun `the buttons choose, take and remove`() {
        val s = CountingSource()
        var removed = 0
        rule.setOmni { PictureButtons(s, enabled = true, onRemove = { removed++ }) }
        rule.onNodeWithText(hebrew(K.MEDIA_PICK)).performClick()
        rule.onNodeWithText(hebrew(K.MEDIA_TAKE_PHOTO)).performClick()
        rule.onNodeWithText(hebrew(K.MEDIA_REMOVE)).performClick()
        assertEquals(listOf(1, 1, 1), listOf(s.picks, s.captures, removed))
    }

    @Test
    fun `without a remove action there is no remove button`() {
        val s = CountingSource()
        rule.setOmni { PictureButtons(s, enabled = true, onRemove = null) }
        assertEquals(0, rule.onAllNodesWithText(hebrew(K.MEDIA_REMOVE)).fetchSemanticsNodes().size)
        rule.onNodeWithText(hebrew(K.MEDIA_PICK)).assertIsEnabled()
        rule.onNodeWithText(hebrew(K.MEDIA_TAKE_PHOTO)).assertIsEnabled()
    }

    @Test
    fun `disabled buttons are disabled`() {
        val s = CountingSource()
        rule.setOmni { PictureButtons(s, enabled = false, onRemove = {}) }
        rule.onNodeWithText(hebrew(K.MEDIA_PICK)).assertIsNotEnabled()
        rule.onNodeWithText(hebrew(K.MEDIA_TAKE_PHOTO)).assertIsNotEnabled()
        rule.onNodeWithText(hebrew(K.MEDIA_REMOVE)).assertIsNotEnabled()
    }
}
