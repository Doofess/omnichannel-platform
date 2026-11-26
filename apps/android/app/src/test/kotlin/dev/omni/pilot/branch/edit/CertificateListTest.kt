package dev.omni.pilot.branch.edit

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.branch.BranchFixtures
import dev.omni.pilot.branch.edit.EditFixtures.body
import dev.omni.pilot.branch.edit.EditFixtures.cardAnswer
import dev.omni.pilot.branch.edit.EditFixtures.cardJson
import dev.omni.pilot.branch.edit.EditFixtures.cardPath
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
class CertificateListTest {
    @get:Rule val rule = createComposeRule()
    private lateinit var h: EditHarness
    private var adds = 0

    @Before fun start() { h = EditHarness() }
    @After fun stop() { h.close() }

    private fun cert(id: String, position: Int, version: Int) = BranchFixtures.certificate(id, "Title $id", position = position, version = version)
    private fun three() = cardJson(certificates = listOf(cert("c1", 1, 5), cert("c2", 2, 7), cert("c3", 3, 9)))
    private fun certPath(id: String, suffix: String = "") = cardPath() + "/certificates/$id" + suffix

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun shown(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun show(role: ActingRole = ActingRole.trainer, json: String = three(), staffId: String = "s1", vararg permissions: String): CardEditModel {
        h.fake.on("GET", cardPath(), cardAnswer(json))
        val model = h.model(h.acting(role, staffId, *permissions))
        rule.setOmni(Lang.he) { CardEditScreen(model, RemoteImages(OkHttpClient()), onDone = {}, onAddCertificate = { adds++ }) }
        rule.waitUntil(5_000) { exists("card-save") }
        return model
    }

    private fun tap(tag: String) = rule.onNodeWithTag(tag).performScrollTo().performClick()

    @Test fun `every certificate shows its title, in position order`() {
        show(json = cardJson(certificates = listOf(cert("c2", 2, 7), cert("c1", 1, 5))))
        assertTrue(exists("cert-c1") && exists("cert-c2"))
        assertTrue(shown("Title c1") && shown("Title c2"))
        rule.onNodeWithTag("cert-c2").performScrollTo()
        val y1 = rule.onNodeWithTag("cert-c1").fetchSemanticsNode().boundsInRoot.top
        val y2 = rule.onNodeWithTag("cert-c2").fetchSemanticsNode().boundsInRoot.top
        assertTrue("position 1 is above position 2", y1 < y2)
    }

    @Test fun `up on the first and down on the last are off, the others work`() {
        show()
        rule.onNodeWithTag("cert-up-c1").performScrollTo().assertIsNotEnabled()
        rule.onNodeWithTag("cert-down-c3").performScrollTo().assertIsNotEnabled()
        rule.onNodeWithTag("cert-down-c1").performScrollTo().assertIsEnabled()
        rule.onNodeWithTag("cert-up-c3").performScrollTo().assertIsEnabled()
    }

    @Test fun `pressing move up sends the position and the certificate's version`() {
        h.fake.on("PATCH", certPath("c2"), cardAnswer(cardJson(version = 4, certificates = listOf(cert("c2", 1, 8), cert("c1", 2, 6), cert("c3", 3, 9)))))
        show()
        tap("cert-up-c2")
        rule.waitUntil(5_000) { h.fake.requestsTo("PATCH", certPath("c2")).isNotEmpty() }
        val sent = body(h.fake.requestsTo("PATCH", certPath("c2")).single())
        assertEquals(JsonPrimitive(1), sent["position"])
        assertEquals(JsonPrimitive(7), sent["expected_version"])
    }

    @Test fun `remove asks first, dismissing sends nothing and confirming removes with the certificate's version`() {
        h.fake.on("POST", certPath("c2", "/remove"), cardAnswer(cardJson(version = 4, certificates = listOf(cert("c1", 1, 5), cert("c3", 2, 10)))))
        show()
        tap("cert-remove-c2")
        rule.waitUntil(5_000) { exists("cert-remove-dialog") }
        assertTrue(shown(hebrew("certificate.removeConfirm")))
        rule.onNodeWithTag("cert-remove-dialog-close").performClick()
        rule.waitUntil(5_000) { !exists("cert-remove-dialog") }
        assertTrue(h.fake.requestsTo("POST", certPath("c2", "/remove")).isEmpty())

        tap("cert-remove-c2")
        rule.waitUntil(5_000) { exists("cert-remove-confirm") }
        rule.onNodeWithTag("cert-remove-confirm").performClick()
        rule.waitUntil(5_000) { !exists("cert-remove-dialog") }
        assertEquals(JsonPrimitive(7), body(h.fake.requestsTo("POST", certPath("c2", "/remove")).single())["expected_version"])
        assertFalse(exists("cert-c2"))
    }

    @Test fun `the rename window refuses an empty title and sends a new one`() {
        h.fake.on("PATCH", certPath("c2"), cardAnswer(cardJson(version = 4, certificates = listOf(cert("c1", 1, 5), cert("c2", 2, 8), cert("c3", 3, 9)))))
        show()
        tap("cert-rename-c2")
        rule.waitUntil(5_000) { exists("cert-rename-dialog") }
        rule.onNodeWithTag("cert-rename-field").performTextClearance()
        rule.onNodeWithTag("cert-rename-save").assertIsNotEnabled()
        assertEquals("FloppyDiskOutline", rule.onNode(androidx.compose.ui.test.hasTestTag("button-icon") and androidx.compose.ui.test.hasAnyAncestor(androidx.compose.ui.test.hasTestTag("cert-rename-save")), useUnmergedTree = true)
            .fetchSemanticsNode().config[dev.omni.pilot.ui.glass.TitleIconName])
        rule.onNodeWithTag("cert-rename-field").performTextInput("Nutrition")
        rule.onNodeWithTag("cert-rename-save").performClick()
        rule.waitUntil(5_000) { !exists("cert-rename-dialog") }
        val sent = body(h.fake.requestsTo("PATCH", certPath("c2")).single())
        assertEquals(JsonPrimitive("Nutrition"), sent["title"])
        assertEquals(JsonPrimitive(7), sent["expected_version"])
    }

    @Test fun `a manager's remove window asks for the reason, and sends it`() {
        h.fake.on("POST", certPath("c2", "/remove"), cardAnswer(cardJson(version = 4, certificates = listOf(cert("c1", 1, 5), cert("c3", 2, 10)))))
        show(ActingRole.vice_manager, three(), "s9", "cards.manage")
        tap("cert-remove-c2")
        rule.waitUntil(5_000) { exists("cert-remove-confirm") }
        rule.onNodeWithTag("cert-remove-confirm").performClick()
        rule.waitUntil(5_000) { shown(hebrew("common.reasonRequired")) }
        assertTrue(h.fake.requestsTo("POST", certPath("c2", "/remove")).isEmpty())
        rule.onNodeWithTag("cert-remove-reason").performTextInput("Expired")
        rule.onNodeWithTag("cert-remove-confirm").performClick()
        rule.waitUntil(5_000) { !exists("cert-remove-dialog") }
        assertEquals(JsonPrimitive("Expired"), body(h.fake.requestsTo("POST", certPath("c2", "/remove")).single())["reason"])
    }

    @Test fun `Add is offered to a trainer and opens the add page`() {
        show()
        assertTrue(shown(hebrew("certificate.add")))
        tap("cert-add")
        assertEquals(1, adds)
    }

    @Test fun `at twelve certificates there is no Add`() {
        show(json = cardJson(certificates = (1..12).map { cert("k$it", it, 1) }))
        assertFalse(exists("cert-add"))
        assertFalse(shown(hebrew("certificate.add")))
        assertTrue(exists("cert-k12"))
    }

    @Test fun `a receptionist owner can change their own certificates (every staff role, plan 2026-11-19 ruling 7)`() {
        show(ActingRole.receptionist)
        assertTrue(exists("cert-c1"))
        assertTrue(exists("cert-add"))
        assertTrue(exists("cert-remove-c1"))
    }

    @Test fun `someone who is neither the owner nor a card manager gets no certificate controls`() {
        show(ActingRole.receptionist, staffId = "s9")
        assertTrue(exists("cert-c1"))
        assertFalse(exists("cert-add"))
        for (tag in listOf("cert-up-c1", "cert-down-c1", "cert-rename-c1", "cert-remove-c1")) assertFalse(tag, exists(tag))
    }

    @Test fun `with media_complete false there is no Add`() {
        show(json = cardJson(mediaComplete = false, certificates = listOf(cert("c1", 1, 5))))
        assertFalse(exists("cert-add"))
    }

    @Test fun `the rename window stars the name, and a manager's reason`() {
        show(ActingRole.vice_manager, three(), "s9", "cards.manage")
        tap("cert-rename-c2")
        rule.waitUntil(5_000) { exists("cert-rename-dialog") }
        rule.onNodeWithTag("cert-rename-field", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("cert-rename-reason", useUnmergedTree = true).assertStarred()
    }

    @Test fun `the rename window of an owner has a starred name and no reason`() {
        show()
        tap("cert-rename-c2")
        rule.waitUntil(5_000) { exists("cert-rename-dialog") }
        rule.onNodeWithTag("cert-rename-field", useUnmergedTree = true).assertStarred()
        check(!exists("cert-rename-reason"))
    }

    @Test fun `a manager's rename press with no reason leaves the page's reason field unfocused`() {
        show(ActingRole.vice_manager, three(), "s9", "cards.manage")
        tap("cert-rename-c2")
        rule.waitUntil(5_000) { exists("cert-rename-dialog") }
        rule.onNodeWithTag("cert-rename-field").performTextInput("x")
        rule.onNodeWithTag("cert-rename-save").performClick()
        rule.waitUntil(5_000) { shown(hebrew("common.reasonRequired")) }
        rule.waitForIdle()
        assertTrue(exists("cert-rename-dialog"))
        rule.onNodeWithTag("reason-input", useUnmergedTree = true).assertIsNotFocused()
    }

    @Test fun `a manager's remove press with no reason leaves the page's reason field unfocused`() {
        show(ActingRole.vice_manager, three(), "s9", "cards.manage")
        tap("cert-remove-c2")
        rule.waitUntil(5_000) { exists("cert-remove-confirm") }
        rule.onNodeWithTag("cert-remove-confirm").performClick()
        rule.waitUntil(5_000) { shown(hebrew("common.reasonRequired")) }
        rule.waitForIdle()
        assertTrue(exists("cert-remove-dialog"))
        rule.onNodeWithTag("reason-input", useUnmergedTree = true).assertIsNotFocused()
    }

    @Test fun `a manager's move press with no reason brings the reason field into view and focuses it`() {
        show(ActingRole.vice_manager, three(), "s9", "cards.manage")
        tap("cert-down-c1")
        rule.waitForIdle()
        rule.onNodeWithTag("reason-input").assertIsDisplayed().assertIsFocused()
    }
}
