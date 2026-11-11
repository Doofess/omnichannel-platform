package dev.omni.pilot.branch

import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.testing.systemBack
import java.time.LocalDate
import okhttp3.OkHttpClient
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class PublicBranchScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val images = RemoteImages(
        OkHttpClient.Builder().addInterceptor { c ->
            okhttp3.Response.Builder().request(c.request()).protocol(okhttp3.Protocol.HTTP_1_1).code(404).message("m")
                .body(ByteArray(0).toResponseBody(null)).build()
        }.build(),
    )
    private val links = object : ExternalLinks {
        override fun open(url: String) = true
        override fun dial(telUrl: String) = true
    }

    private var view: android.view.View? = null
    private var backs = 0

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun show() {
        val json = BranchFixtures.json().replace("\"gallery\":[]", "\"gallery\":[${BranchFixtures.media("g0")},${BranchFixtures.media("g1")}]")
        fake.on("GET", BranchFixtures.PATH, Answer.ok(json))
        val branch = BranchModel(fake.api, "b1", { 0L }, kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined))
        rule.setOmni(Lang.he) {
            view = androidx.compose.ui.platform.LocalView.current
            PublicBranchScreen(branch, Lang.he, LocalDate.of(2026, 11, 2), images, links, onBack = { backs++ })
        }
    }

    @Test fun `an open gallery viewer hides the public page behind it from accessibility services`() {
        show()
        rule.waitUntil(5_000) { exists("gallery-1") }
        assertTrue(exists("branch-hours"))
        rule.onNodeWithTag("gallery-1").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("image-viewer") }
        rule.onNodeWithTag("branch-hours").assertDoesNotExist()
        rule.onNodeWithTag("viewer-close").performClick()
        rule.waitUntil(5_000) { !exists("image-viewer") }
        assertTrue(exists("branch-hours"))
    }

    @Test fun `there is no Back button on the page, and Android back still calls onBack`() {
        show()
        rule.waitUntil(5_000) { exists("branch-hours") }
        rule.onNodeWithTag("branch-public-back").assertDoesNotExist()
        rule.systemBack()
        assertEquals(1, backs)
    }

    @Test fun `the public gallery viewer starts below the status bar`() {
        show()
        rule.waitUntil(5_000) { exists("gallery-1") }
        // Claim a 100 px status bar the way the system does, so safeDrawing reports it.
        rule.runOnUiThread {
            val decor = view!!.rootView
            ViewCompat.dispatchApplyWindowInsets(
                decor,
                WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, 100, 0, 0)).build(),
            )
        }
        rule.waitForIdle()
        rule.onNodeWithTag("gallery-1").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("viewer-title") }
        val top = rule.onNodeWithTag("viewer-title").fetchSemanticsNode().boundsInRoot.top
        assertTrue("viewer title top was $top px", top >= 100f)
    }
}
