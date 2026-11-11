package dev.omni.pilot.branch

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.isolate
import java.time.LocalDate
import okhttp3.OkHttpClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class BranchPageTest {
    @get:Rule val rule = createComposeRule()
    private val images = RemoteImages(OkHttpClient())
    private val dialled = mutableListOf<String>()
    private val opened = mutableListOf<String>()
    private val links = object : ExternalLinks {
        override fun open(url: String): Boolean { opened += url; return true }
        override fun dial(telUrl: String): Boolean { dialled += telUrl; return true }
    }
    private val today = LocalDate.of(2026, 11, 2)

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun count(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().size
    private fun shown(text: String) = count(text) > 0

    private fun show(
        state: BranchState,
        onRetry: () -> Unit = {},
        onExpired: () -> Unit = {},
        onGallery: (Int) -> Unit = {},
    ) = rule.setOmni(Lang.he) {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            BranchPage(state, Lang.he, today, images, links, onRetry, onExpired, onGallery)
        }
    }

    @Test fun `hours rows show today, closed and special texts and the windows as isolates`() {
        show(BranchState.Ready(BranchFixtures.info()))
        assertEquals(1, count(hebrew("hours.today")))
        assertEquals(1, count(hebrew("hours.closed")))
        assertEquals(1, count(hebrew("hours.special")))
        assertTrue(shown(isolate("08:00–13:00, 17:00–22:00")))
        assertTrue(shown(isolate("06:00–23:00")))
    }

    @Test fun `the branch name follows the language and the phone buttons dial their tel link`() {
        show(BranchState.Ready(BranchFixtures.info()))
        assertTrue(shown("סניף בדיקה"))
        rule.onNodeWithTag("branch-call-customer-service").performScrollTo().performClick()
        assertEquals(listOf("tel:+97239876543"), dialled)
    }

    @Test fun `the branch has a WhatsApp button first, then customer service, and no reception call button (D411)`() {
        show(BranchState.Ready(BranchFixtures.info()))
        assertTrue(exists("branch-whatsapp"))
        assertTrue(exists("branch-call-customer-service"))
        assertFalse(exists("branch-call-reception"))
        val tags = listOf("branch-whatsapp", "branch-call-customer-service", "branch-map-google", "branch-map-waze")
        val tops = tags.map { rule.onNodeWithTag(it).fetchSemanticsNode().positionInRoot.y }
        assertEquals(tops.sorted(), tops)
        assertEquals(tops.distinct(), tops)
    }

    @Test fun `map buttons exist only with map links`() {
        show(BranchState.Ready(BranchFixtures.info(maps = false)))
        assertFalse(exists("branch-map-google"))
        assertFalse(exists("branch-map-waze"))
    }

    @Test fun `with map links the Google Maps, Waze and WhatsApp buttons open their https links`() {
        show(BranchState.Ready(BranchFixtures.info()))
        rule.onNodeWithTag("branch-map-google").performScrollTo().performClick()
        rule.onNodeWithTag("branch-map-waze").performScrollTo().performClick()
        rule.onNodeWithTag("branch-whatsapp").performScrollTo().performClick()
        assertEquals(listOf("https://maps.google.com/?q=1", "https://waze.com/ul?q=1", "https://wa.me/972500000000"), opened)
    }

    @Test fun `an http whatsapp link shows no WhatsApp button`() {
        show(BranchState.Ready(BranchFixtures.info(whatsapp = "http://wa.me/972500000000")))
        assertFalse(exists("branch-whatsapp"))
        assertTrue(isHttps("https://x"))
        assertFalse(isHttps("http://x"))
        assertFalse(isHttps(null))
    }

    @Test fun `Failed shows the load error and Try again calls onRetry`() {
        var retried = 0
        show(BranchState.Failed, onRetry = { retried++ })
        assertTrue(shown(hebrew("branch.loadFailed")))
        rule.onNodeWithTag("branch-retry").performClick()
        assertEquals(1, retried)
    }

    @Test fun `a page with incomplete media and no background renders`() {
        show(BranchState.Ready(BranchFixtures.info(background = false, gallery = 0, mediaComplete = false)))
        assertTrue(shown("סניף בדיקה"))
        assertFalse(exists("branch-gallery"))
    }

    @Test fun `a gallery tap reports the picture index`() {
        var tapped = -1
        show(BranchState.Ready(BranchFixtures.info(gallery = 3)), onGallery = { tapped = it })
        rule.onNodeWithTag("gallery-1").performScrollTo().performClick()
        assertEquals(1, tapped)
    }
}
