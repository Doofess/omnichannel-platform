package dev.omni.pilot.branch

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToIndex
import dev.omni.pilot.ui.assertWhatsAppLogo
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.formatPhone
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
        edit: BranchEditActions? = null,
        lang: Lang = Lang.he,
    ) = rule.setOmni(lang) {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            BranchPage(state, lang, today, images, links, onRetry, onExpired, onGallery, edit = edit)
        }
    }

    private fun top(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().positionInRoot.y
    private fun left(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().positionInRoot.x

    @Test fun `hours rows show today, closed and special texts and the windows as isolates`() {
        show(BranchState.Ready(BranchFixtures.info()))
        assertEquals(1, count(hebrew("hours.today")))
        assertEquals(1, count(hebrew("hours.closed")))
        assertEquals(1, count(hebrew("hours.special")))
        assertTrue(shown(isolate("08:00–13:00, 17:00–22:00")))
        assertTrue(shown(isolate("06:00–23:00")))
    }

    @Test fun `the branch name follows the language and customer service opens a WhatsApp chat, never a call`() {
        show(BranchState.Ready(BranchFixtures.info()))
        assertTrue(shown("סניף בדיקה"))
        rule.onNodeWithTag("branch-whatsapp-customer-service").performScrollTo().performClick()
        assertEquals(listOf("https://wa.me/97239876543"), opened)
        assertTrue(dialled.isEmpty())
    }

    @Test fun `the customer-service button is WhatsApp green with the number isolated and the branch button names the branch`() {
        show(BranchState.Ready(BranchFixtures.info()))
        rule.assertWhatsAppLogo("branch-whatsapp-customer-service")
        val label = rule.onNodeWithTag("branch-whatsapp-customer-service").fetchSemanticsNode().config
            .getOrNull(SemanticsProperties.Text)!!.joinToString("") { it.text }
        assertEquals(hebrew("branch.customerService") + " " + isolate(formatPhone("+97239876543")), label)
        val branch = rule.onNodeWithTag("branch-whatsapp").fetchSemanticsNode().config
            .getOrNull(SemanticsProperties.Text)!!.joinToString("") { it.text }
        assertEquals(hebrew("appointments.messageBranch"), branch)
    }

    @Test fun `no customer-service number or an http link shows no customer-service button`() {
        val base = BranchFixtures.info()
        show(BranchState.Ready(base.copy(phones = base.phones.copy(customer_service = null))))
        assertFalse(exists("branch-whatsapp-customer-service"))
    }

    @Test fun `a customer-service link that is not https shows no button`() {
        val base = BranchFixtures.info()
        val cs = base.phones.customer_service!!
        show(BranchState.Ready(base.copy(phones = base.phones.copy(customer_service = cs.copy(whatsapp_url = "http://wa.me/97239876543")))))
        assertFalse(exists("branch-whatsapp-customer-service"))
    }

    @Test fun `the branch has a WhatsApp button first, then customer service, and no reception call button (D411)`() {
        show(BranchState.Ready(BranchFixtures.info()))
        assertTrue(exists("branch-whatsapp"))
        rule.assertWhatsAppLogo("branch-whatsapp")
        assertTrue(exists("branch-whatsapp-customer-service"))
        assertFalse(exists("branch-call-customer-service"))
        assertFalse(exists("branch-call-reception"))
        val tags = listOf("branch-whatsapp", "branch-whatsapp-customer-service", "branch-map-google", "branch-map-waze")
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

    // The gallery slider (D413) ---------------------------------------------------------------------------------------

    @Test fun `the gallery row sits between the edit button and the hours card, with no heading`() {
        show(BranchState.Ready(BranchFixtures.info(gallery = 3)), edit = BranchEditActions(info = {}))
        assertTrue(exists("branch-edit-open-info"))
        assertTrue(top("branch-edit-open-info") < top("branch-gallery"))
        assertTrue(top("branch-gallery") < top("branch-hours"))
        assertEquals("the row has no heading", 0, count(hebrew("branch.gallery")))
    }

    @Test fun `the gallery cells are square, about a third of the width, with the next one peeking in`() {
        show(BranchState.Ready(BranchFixtures.info(gallery = 8)))
        val cell = rule.onNodeWithTag("gallery-0").fetchSemanticsNode().boundsInRoot
        assertEquals(cell.width, cell.height, 1f)
        val row = rule.onNodeWithTag("branch-gallery").fetchSemanticsNode().boundsInRoot
        assertTrue("a cell is ${cell.width} px of a ${row.width} px row", cell.width in row.width * 0.25f..row.width * 0.4f)
        assertTrue("the fourth cell starts inside the row", exists("gallery-3"))
    }

    @Test fun `with eight pictures the row scrolls sideways to the last one`() {
        show(BranchState.Ready(BranchFixtures.info(gallery = 8)))
        assertFalse("the last cell is off screen", exists("gallery-7"))
        rule.onNodeWithTag("branch-gallery").performScrollToIndex(7)
        rule.waitUntil(5_000) { exists("gallery-7") }
    }

    @Test fun `in Hebrew the first picture is at the right`() {
        show(BranchState.Ready(BranchFixtures.info(gallery = 3)))
        assertTrue("Hebrew reads right to left", left("gallery-0") > left("gallery-1"))
    }

    @Test fun `in English the first picture is at the left`() {
        show(BranchState.Ready(BranchFixtures.info(gallery = 3)), lang = Lang.en)
        assertTrue(left("gallery-0") < left("gallery-1"))
    }

    @Test fun `a branch with no pictures has no row`() {
        show(BranchState.Ready(BranchFixtures.info(gallery = 0)))
        assertFalse(exists("branch-gallery"))
        assertTrue(exists("branch-hours"))
    }

    @Test fun `one picture is one cell`() {
        show(BranchState.Ready(BranchFixtures.info(gallery = 1)))
        assertTrue(exists("gallery-0"))
        assertFalse(exists("gallery-1"))
    }

    @Test fun `the page has the one edit button and neither the gallery nor the location button`() {
        val calls = mutableListOf<String>()
        show(BranchState.Ready(BranchFixtures.info()), edit = BranchEditActions(info = { calls += "info" }))
        rule.onNodeWithTag("branch-edit-open-info").performScrollTo().performClick()
        assertEquals(listOf("info"), calls)
        assertFalse(exists("branch-edit-open-gallery"))
        assertFalse(exists("branch-edit-open-location"))
    }

    @Test fun `the page has no edit button without edit rights`() {
        show(BranchState.Ready(BranchFixtures.info()))
        assertFalse(exists("branch-edit-open-info"))
    }
}
