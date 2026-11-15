package dev.omni.pilot.branch

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.dialogBack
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

    private var backs = 0

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun show() {
        val json = BranchFixtures.json().replace("\"gallery\":[]", "\"gallery\":[${BranchFixtures.media("g0")},${BranchFixtures.media("g1")}]")
        fake.on("GET", BranchFixtures.PATH, Answer.ok(json))
        val branch = BranchModel(fake.api, "b1", { 0L }, kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined))
        rule.setOmni(Lang.he) {
            PublicBranchScreen(branch, Lang.he, LocalDate.of(2026, 11, 2), images, links, onBack = { backs++ })
        }
    }

    @Test fun `an open gallery popup hides the public page behind it from accessibility services`() {
        show()
        rule.waitUntil(5_000) { exists("gallery-1") }
        assertTrue(exists("branch-hours"))
        rule.onNodeWithTag("gallery-1").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("gallery-popup-page-1") }
        rule.onNodeWithTag("branch-hours").assertDoesNotExist()
        rule.onNodeWithTag("gallery-popup-scrim").performTouchInput { click(Offset(8f, 8f)) }
        rule.waitUntil(5_000) { !exists("gallery-popup") }
        assertTrue(exists("branch-hours"))
        assertEquals(0, backs)
    }

    @Test fun `Android's back closes the popup first and only the next back leaves the page`() {
        show()
        rule.waitUntil(5_000) { exists("gallery-1") }
        rule.onNodeWithTag("gallery-1").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("gallery-popup") }
        rule.dialogBack()
        rule.waitUntil(5_000) { !exists("gallery-popup") }
        assertEquals("the popup took the back", 0, backs)
        rule.systemBack()
        assertEquals(1, backs)
    }

    @Test fun `there is no Back button on the page, and Android back still calls onBack`() {
        show()
        rule.waitUntil(5_000) { exists("branch-hours") }
        rule.onNodeWithTag("branch-public-back").assertDoesNotExist()
        rule.systemBack()
        assertEquals(1, backs)
    }
}
