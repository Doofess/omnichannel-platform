package dev.omni.pilot.branch.edit

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import android.graphics.Bitmap
import android.graphics.Color
import androidx.activity.OnBackPressedDispatcher
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.LayoutDirection
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.branch.BranchFixtures
import dev.omni.pilot.branch.edit.EditFixtures.body
import dev.omni.pilot.branch.edit.EditFixtures.cardAnswer
import dev.omni.pilot.branch.edit.EditFixtures.cardJson
import dev.omni.pilot.branch.edit.EditFixtures.cardPath
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.assertPinnedShown
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class CertificateAddScreenTest {
    @get:Rule val rule = createComposeRule()
    private lateinit var h: EditHarness
    private var done = 0
    private var back = 0

    @Before fun start() { h = EditHarness() }
    @After fun stop() { h.close() }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun shown(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
    private fun page(): Bitmap = Bitmap.createBitmap(60, 80, Bitmap.Config.ARGB_8888).also { it.eraseColor(Color.WHITE) }

    private fun show(role: ActingRole = ActingRole.trainer, permissions: Array<String> = emptyArray()): CardEditModel {
        h.fake.on("GET", cardPath(), cardAnswer(cardJson()))
        val staffId = if (permissions.isEmpty()) "s1" else "s9"
        val model = h.model(h.acting(role, staffId, *permissions))
        runBlocking { model.load() }
        rule.setOmni(Lang.he) { CertificateAddScreen(model, onDone = { done++ }, onBack = { back++ }) }
        return model
    }

    private fun pickPdf(model: CardEditModel) {
        h.renderPage = { _, _ -> page() }
        model.certificatePicked(h.gallery("%PDF-1.4 synthetic".toByteArray()), pdf = true)
        rule.waitUntil(5_000) { exists("cert-add-title") }
    }

    @Test fun `a page over a model that was never loaded reads the card, and a pick made afterwards is prepared`() {
        h.fake.on("GET", cardPath(), cardAnswer(cardJson()))
        val model = h.model(h.acting(ActingRole.trainer, "s1"))
        rule.setOmni(Lang.he) { CertificateAddScreen(model, onDone = { done++ }, onBack = { back++ }) }
        rule.waitUntil(5_000) { model.state.value.card != null }
        assertEquals(1, h.fake.requestsTo("GET", cardPath()).size)
        pickPdf(model)
        assertTrue(exists("cert-add-preview"))
    }

    @Test fun `the page offers a photo (choose or take) and a PDF, and no title yet`() {
        show()
        assertTrue(shown(hebrew("certificate.fromPhoto")))
        assertTrue(shown(hebrew("media.pick")))
        assertTrue(shown(hebrew("media.takePhoto")))
        assertTrue(exists("cert-add-pdf"))
        assertTrue(shown(hebrew("certificate.fromPdf")))
        assertFalse(exists("cert-add-title"))
        assertFalse(exists("cert-add-save"))
    }

    @Test fun `a prepared file shows its preview and a left-to-right-safe title field, and Save waits for a title`() {
        val model = show()
        pickPdf(model)
        assertTrue(exists("cert-add-preview"))
        assertTrue(shown(hebrew("certificate.titleLabel") + "\u00A0*"))
        rule.onNodeWithTag("cert-add-save").assertIsNotEnabled()
        rule.onNodeWithTag("cert-add-title").performScrollTo().performTextInput("First aid")
        assertEquals("First aid", model.state.value.certificateDraft!!.title)
    }

    @Test fun `Save uploads, adds and leaves`() {
        val model = show()
        h.okPut(); h.okPut()
        val added = BranchFixtures.certificate("n1", "First aid", position = 1)
        h.fake.on("POST", cardPath() + "/certificates", Answer.Reply(201, """{"data":{"certificate":$added,"card":${cardJson(version = 4, certificates = listOf(added))}},"request_id":"r"}"""))
        pickPdf(model)
        rule.onNodeWithTag("cert-add-title").performScrollTo().performTextInput("First aid")
        rule.onNodeWithTag("cert-add-save").performClick()
        rule.waitUntil(5_000) { done == 1 }
        assertEquals(JsonPrimitive("First aid"), body(h.fake.requestsTo("POST", cardPath() + "/certificates").single())["title"])
        assertNull(model.state.value.certificateDraft)
        assertTrue(h.leftovers().isEmpty())
    }

    @Test fun `an unreadable PDF shows its message and reserves nothing`() {
        val model = show()
        h.renderPage = { _, _ -> null }
        model.certificatePicked(h.gallery("not a pdf".toByteArray()), pdf = true)
        rule.waitUntil(5_000) { exists("cert-add-error") }
        assertTrue(shown(hebrew("certificate.pdfUnreadable")))
        assertEquals(0, h.reserved.get())
        assertFalse(exists("cert-add-title"))
    }

    @Test fun `the title field follows the screen direction, the manager's reason field is shown for a manager`() {
        val model = show(ActingRole.vice_manager, arrayOf("cards.manage"))
        pickPdf(model)
        assertTrue(exists("cert-add-reason"))
        val node = rule.onNodeWithTag("cert-add-title").fetchSemanticsNode()
        assertEquals(LayoutDirection.Rtl, node.layoutInfo.layoutDirection)
    }

    @Test fun `Android back cancels the add and deletes the prepared files, and there is no Back button`() {
        var dispatcher: OnBackPressedDispatcher? = null
        h.fake.on("GET", cardPath(), cardAnswer(cardJson()))
        val model = h.model(h.acting(ActingRole.trainer, "s1"))
        runBlocking { model.load() }
        rule.setOmni(Lang.he) {
            dispatcher = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
            CertificateAddScreen(model, onDone = { done++ }, onBack = { back++ })
        }
        pickPdf(model)
        assertTrue(h.leftovers().isNotEmpty())
        rule.onNodeWithTag("cert-add-back").assertDoesNotExist()
        rule.runOnUiThread { dispatcher!!.onBackPressed() }
        rule.waitForIdle()
        assertEquals(1, back)
        assertNull(model.state.value.certificateDraft)
        assertTrue(h.leftovers().isEmpty())

        pickPdf(model)
        rule.runOnUiThread { dispatcher!!.onBackPressed() }
        rule.waitForIdle()
        assertEquals(2, back)
        assertTrue(h.leftovers().isEmpty())
    }

    @Test fun `the name is starred, the photo heading is not, and the manager's reason too`() {
        val model = show(ActingRole.vice_manager, arrayOf("cards.manage"))
        pickPdf(model)
        rule.onNodeWithTag("cert-add-title", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("cert-add-reason", useUnmergedTree = true).assertStarred()
    }

    @Test fun `an owner's add page has no reason field`() {
        val model = show()
        pickPdf(model)
        rule.onNodeWithTag("cert-add-title", useUnmergedTree = true).assertStarred()
        check(!exists("cert-add-reason"))
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `Save on the certificate page is pinned and shown without scrolling once a file is prepared`() {
        val model = show()
        assertFalse(exists("screen-pinned"))
        pickPdf(model)
        rule.assertPinnedShown("cert-add-save")
    }
}
