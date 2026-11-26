package dev.omni.pilot.branch.edit

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.activity.OnBackPressedDispatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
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
import dev.omni.pilot.api.model.SocialPlatformInput
import dev.omni.pilot.branch.edit.EditFixtures.cardAnswer
import dev.omni.pilot.branch.edit.EditFixtures.cardJson
import dev.omni.pilot.branch.edit.EditFixtures.cardPath
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.assertPinnedShown
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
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
class CardEditScreenTest {
    @get:Rule val rule = createComposeRule()
    private lateinit var h: EditHarness
    private var done = 0
    private var back = 0

    @Before fun start() { h = EditHarness() }
    @After fun stop() { h.close() }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun shown(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
    private fun count(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().size

    private fun show(role: ActingRole, json: String = cardJson(), staffId: String = "s1", vararg permissions: String, lang: Lang = Lang.he): CardEditModel {
        h.fake.on("GET", cardPath(), cardAnswer(json))
        val model = h.model(h.acting(role, staffId, *permissions))
        rule.setOmni(lang) { CardEditScreen(model, RemoteImages(OkHttpClient()), onDone = { done++ }) }
        rule.waitUntil(5_000) { exists("card-save") }
        return model
    }

    @Test fun `link fields are left to right in Hebrew, one per network, named by card platform`() {
        show(ActingRole.trainer)
        assertEquals(8, SocialPlatformInput.entries.size)
        for (platform in SocialPlatformInput.entries) {
            val node = rule.onNodeWithTag("link-${platform.name}").fetchSemanticsNode()
            assertEquals(platform.name, LayoutDirection.Ltr, node.layoutInfo.layoutDirection)
        }
        for (platform in SocialPlatformInput.entries) {
            assertEquals(platform.name, 1, rule.onAllNodes(hasTestTag("link-${platform.name}")).fetchSemanticsNodes().size)
            assertTrue(platform.name, shown(hebrew("card.platform.${platform.name}")))
        }
        assertTrue(shown(hebrew("cardEdit.links")))
    }

    @Test fun `an owner trainer sees the picture controls and no reason field`() {
        show(ActingRole.trainer)
        assertTrue(exists("card-edit-photo"))
        assertTrue(exists("card-edit-background"))
        assertEquals("choose twice, once per picture", 2, count(hebrew("media.pick")))
        assertEquals(2, count(hebrew("media.takePhoto")))
        assertEquals("only the stored background can be removed; a stored photo is replaced, not removed", 1, count(hebrew("media.remove")))
        assertFalse(exists("reason-input"))
        assertFalse(shown(hebrew("cardEdit.mediaNeedsRole")))
    }

    @Test fun `card editor shows photo controls to a receptionist on their own card`() {
        show(ActingRole.receptionist)
        assertFalse(shown(hebrew("cardEdit.mediaNeedsRole")))
        assertFalse(exists("card-edit-needs-role"))
        assertTrue(exists("card-edit-photo"))
        assertEquals("one picture, so one choose button", 1, count(hebrew("media.pick")))
        assertEquals(1, count(hebrew("media.takePhoto")))
        assertTrue(exists("card-edit-bio"))
    }

    @Test fun `the background control stays hidden for a receptionist on their own card and shown for a trainer`() {
        show(ActingRole.receptionist)
        assertFalse(exists("card-edit-background"))
    }

    @Test fun `the background control is shown for a trainer on their own card`() {
        show(ActingRole.trainer)
        assertTrue(exists("card-edit-background"))
    }

    @Test fun `media_complete false hides the picture buttons and says why`() {
        show(ActingRole.trainer, cardJson(mediaComplete = false))
        assertTrue(shown(hebrew("branch.mediaUnavailable")))
        assertEquals(0, count(hebrew("media.pick")))
        assertEquals(0, count(hebrew("media.takePhoto")))
        assertTrue(exists("card-edit-bio"))
    }

    @Test fun `a manager sees the reason field and presses Save without a reason to see why nothing was sent`() {
        show(ActingRole.vice_manager, cardJson(phoneVisible = false), "s9", "cards.manage")
        assertTrue(exists("reason-input"))
        assertFalse("the phone switch is not offered while the phone is off", exists("card-edit-phone"))
        rule.onNodeWithTag("card-edit-bio").performScrollTo().performTextInput(" more")
        rule.onNodeWithTag("card-save").performClick()
        rule.waitUntil(5_000) { shown(hebrew("common.reasonRequired")) }
        assertTrue(h.fake.requestsTo("PATCH", cardPath()).isEmpty())
    }

    @Test fun `a manager sees the phone switch while it is on`() {
        show(ActingRole.vice_manager, cardJson(phoneVisible = true), "s9", "cards.manage")
        assertTrue(exists("card-edit-phone"))
        assertTrue(shown(hebrew("cardEdit.showPhoneHelp")))
    }

    @Test fun `Save is off until something changes, then saves and leaves`() {
        h.fake.on("PATCH", cardPath(), cardAnswer(cardJson(version = 4, bio = "Hello more")))
        show(ActingRole.trainer)
        rule.onNodeWithTag("card-save").assertIsNotEnabled()
        rule.onNodeWithTag("card-edit-bio").performScrollTo().performTextInput(" more")
        rule.onNodeWithTag("card-save").performClick()
        rule.waitUntil(5_000) { done == 1 }
        assertEquals(1, h.fake.requestsTo("PATCH", cardPath()).size)
    }

    @Test fun `after a photo pick Remove shows for the new photo as well`() {
        val model = show(ActingRole.trainer)
        assertEquals(1, count(hebrew("media.remove")))
        model.picked(SLOT_PHOTO, h.gallery())
        rule.waitUntil(5_000) { exists("crop-screen") }
        rule.onNodeWithTag("crop-skip").performClick()
        rule.waitUntil(5_000) { !exists("crop-screen") && model.state.value.draft.photo is PictureSlot.New }
        rule.waitUntil(5_000) { count(hebrew("media.remove")) == 2 }
        assertEquals(2, count(hebrew("media.remove")))
    }

    @Test fun `a pick covers the form with the crop screen, and Back from it removes the copy`() {
        val model = show(ActingRole.trainer)
        model.picked(SLOT_PHOTO, h.gallery())
        rule.waitUntil(5_000) { exists("crop-screen") }
        assertTrue(h.leftovers().isNotEmpty())
        rule.onNodeWithTag("crop-skip").performClick()
        rule.waitUntil(5_000) { !exists("crop-screen") && model.state.value.draft.photo is PictureSlot.New }
        assertTrue(model.state.value.draft.photo is PictureSlot.New)
        model.picked(SLOT_BACKGROUND, h.gallery())
        rule.waitUntil(5_000) { exists("crop-screen") }
        model.cropCancelled()
        rule.waitUntil(5_000) { !exists("crop-screen") }
        // The prepared photo and its small version; the cancelled pick's copy is gone.
        assertEquals(2, h.leftovers().size)
    }

    @Test fun `there is no Back button, Android back is left to the host`() {
        show(ActingRole.trainer)
        rule.onNodeWithTag("card-edit-back").assertDoesNotExist()
    }

    @Test fun `while a Save is out Back is off and the system back is swallowed, and both work again after it fails`() {
        var dispatcher: OnBackPressedDispatcher? = null
        val hold = h.fake.hold("PATCH", cardPath())
        h.fake.on("PATCH", cardPath(), Answer.problem(500, "INTERNAL"))
        h.fake.on("GET", cardPath(), cardAnswer(cardJson()))
        val model = h.model(h.acting(ActingRole.trainer, "s1"))
        rule.setOmni(Lang.he) {
            dispatcher = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
            CardEditScreen(model, RemoteImages(OkHttpClient()), onDone = { done++ })
        }
        rule.waitUntil(5_000) { exists("card-save") }
        rule.onNodeWithTag("card-edit-bio").performScrollTo().performTextInput(" more")
        rule.onNodeWithTag("card-save").performClick()
        rule.waitUntil(5_000) { hold.isReached && model.state.value.busy }
        rule.waitForIdle()
        rule.onNodeWithTag("card-edit-back").assertDoesNotExist()
        assertTrue("the system back is taken while the write is out", dispatcher!!.hasEnabledCallbacks())
        hold.release()
        rule.waitUntil(5_000) { !model.state.value.busy }
        rule.waitForIdle()
        assertFalse(dispatcher!!.hasEnabledCallbacks())
        rule.onNodeWithTag("card-edit-back").assertDoesNotExist()
    }

    @Test fun `a manager's reason is starred and the bio is not, and an owner has no reason field`() {
        show(ActingRole.vice_manager, cardJson(phoneVisible = false), "s9", "cards.manage")
        rule.onNodeWithTag("reason-input", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("card-edit-bio", useUnmergedTree = true).assertNotStarred()
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `Save on the card editor is pinned and shown without scrolling`() {
        show(ActingRole.trainer)
        rule.assertPinnedShown("card-save")
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `a failed Save from the bottom of a long form brings the error banner into view`() {
        h.fake.on("PATCH", cardPath(), Answer.problem(500, "INTERNAL"))
        show(ActingRole.vice_manager, cardJson(phoneVisible = false), "s9", "cards.manage")
        rule.onNodeWithTag("card-edit-bio").performScrollTo().performTextInput(" more")
        rule.onNodeWithTag("reason-input").performScrollTo().performTextInput("why")
        rule.onNodeWithTag("card-save").performClick()
        rule.waitUntil(5_000) { exists("card-edit-error") }
        rule.waitForIdle()
        rule.onNodeWithTag("card-edit-error").assertIsDisplayed()
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `each Save with the reason missing scrolls to the reason field and focuses it`() {
        show(ActingRole.vice_manager, cardJson(phoneVisible = false), "s9", "cards.manage")
        rule.onNodeWithTag("card-edit-bio").performScrollTo().performTextInput(" more")
        rule.onNodeWithTag("card-save").performClick()
        rule.waitUntil(5_000) { shown(hebrew("common.reasonRequired")) }
        rule.waitForIdle()
        rule.onNodeWithTag("reason-input").assertIsDisplayed().assertIsFocused()
        rule.onNodeWithTag("card-edit-bio").performScrollTo()
        rule.onNodeWithTag("reason-input").assertIsNotDisplayed()
        rule.onNodeWithTag("card-save").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("reason-input").assertIsDisplayed().assertIsFocused()
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `coming back to the page does not focus the reason field without a press`() {
        h.fake.on("GET", cardPath(), cardAnswer(cardJson(phoneVisible = false)))
        val model = h.model(h.acting(ActingRole.vice_manager, "s9", "cards.manage"))
        var shownScreen by mutableStateOf(true)
        rule.setOmni(Lang.he) { if (shownScreen) CardEditScreen(model, RemoteImages(OkHttpClient()), onDone = { done++ }) }
        rule.waitUntil(5_000) { exists("card-save") }
        rule.onNodeWithTag("card-edit-bio").performScrollTo().performTextInput(" more")
        rule.onNodeWithTag("card-save").performClick()
        rule.waitUntil(5_000) { shown(hebrew("common.reasonRequired")) }
        rule.waitForIdle()
        rule.onNodeWithTag("reason-input").assertIsDisplayed().assertIsFocused()
        shownScreen = false
        rule.waitForIdle()
        shownScreen = true
        rule.waitUntil(5_000) { exists("card-save") }
        rule.waitForIdle()
        rule.onNodeWithTag("card-edit-bio").performScrollTo()
        rule.waitForIdle()
        rule.onNodeWithTag("reason-input", useUnmergedTree = true).assertIsNotFocused()
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `a Save with a bad link scrolls to that link and focuses it, and sends nothing`() {
        show(ActingRole.trainer)
        rule.onNodeWithTag("link-website").performScrollTo().performTextInput("not a link")
        rule.onNodeWithTag("card-edit-bio").performScrollTo()
        rule.onNodeWithTag("link-website").assertIsNotDisplayed()
        rule.onNodeWithTag("card-save").performClick()
        rule.waitUntil(5_000) { shown(hebrew("cardEdit.linkInvalid")) }
        rule.waitForIdle()
        rule.onNodeWithTag("link-website").assertIsDisplayed().assertIsFocused()
        assertTrue(h.fake.requestsTo("PATCH", cardPath()).isEmpty())
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `a second no-camera press brings the banner into view again`() {
        val model = show(ActingRole.trainer)
        rule.onNodeWithTag("card-edit-bio").performScrollTo()
        model.noCamera()
        rule.waitUntil(5_000) { exists("card-edit-error") }
        rule.waitForIdle()
        rule.onNodeWithTag("card-edit-error").assertIsDisplayed()
        rule.onNodeWithTag("link-website").performScrollTo()
        rule.onNodeWithTag("card-edit-error").assertIsNotDisplayed()
        model.noCamera()
        rule.waitForIdle()
        rule.onNodeWithTag("card-edit-error").assertIsDisplayed()
    }
}
