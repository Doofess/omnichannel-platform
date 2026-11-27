package dev.omni.pilot.branch

import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import dev.omni.pilot.R
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.ui.Feedback
import org.junit.Before
import dev.omni.pilot.testing.english
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The map buttons with and without a brand's own mark (D416). The marks here are a stand-in drawable, not a brand's file. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class ContactButtonsTest {
    @get:Rule val rule = createComposeRule()
    private val opened = mutableListOf<String>()
    private var linkResult = true
    private val links = object : ExternalLinks {
        override fun open(url: String): Boolean { opened += url; return linkResult }
        override fun dial(telUrl: String): Boolean { opened += telUrl; return linkResult }
    }

    @Before fun cleanNote() = Feedback.clear()
    private val standIn = R.drawable.ic_stat_notice

    private fun show(marks: MapMarks? = null) = rule.setOmni(Lang.en) {
        if (marks == null) ContactButtons(BranchFixtures.info(), links) else ContactButtons(BranchFixtures.info(), links, marks = marks)
    }

    private fun node(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode()
    private fun text(tag: String) = node(tag).config.getOrNull(SemanticsProperties.Text)?.map { it.text }
    private fun description(tag: String) = node(tag).config.getOrNull(SemanticsProperties.ContentDescription)
    private fun shown(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    @Test fun `no brand mark is approved yet, so the app ships the map buttons as words`() {
        assertEquals(MapMarks(google = null, waze = null), MapMarks.Approved)
        show()
        assertEquals(listOf(english("branch.mapsGoogle")), text("branch-map-google"))
        assertEquals(listOf(english("branch.mapsWaze")), text("branch-map-waze"))
        assertTrue(node("branch-map-google").positionInRoot.y < node("branch-map-waze").positionInRoot.y)
    }

    @Test fun `with both marks the map buttons are round, 48 dp, without words, and their names are the labels`() {
        show(MapMarks(google = standIn, waze = standIn))
        for ((tag, key) in listOf("branch-map-google" to "branch.mapsGoogle", "branch-map-waze" to "branch.mapsWaze")) {
            rule.onNodeWithTag(tag).assertWidthIsEqualTo(48.dp).assertHeightIsEqualTo(48.dp).assertHasClickAction()
            assertNull(text(tag))
            assertEquals(listOf(english(key)), description(tag))
            assertEquals(Role.Button, node(tag).config.getOrNull(SemanticsProperties.Role))
        }
        assertTrue(!shown(english("branch.mapsGoogle")) && !shown(english("branch.mapsWaze")))
        // side by side in one row, Google Maps first in the reading direction
        assertEquals(node("branch-map-google").positionInRoot.y, node("branch-map-waze").positionInRoot.y)
        assertTrue(node("branch-map-google").positionInRoot.x < node("branch-map-waze").positionInRoot.x)
    }

    @Test fun `every contact button shows the note when nothing can open it, and none when it opens`() {
        show(MapMarks(google = standIn, waze = null))
        val tags = listOf("branch-whatsapp", "branch-whatsapp-customer-service", "branch-map-google", "branch-map-waze")
        for (tag in tags) {
            linkResult = true
            rule.onNodeWithTag(tag).performClick()
            assertNull(tag, Feedback.message.value)
            linkResult = false
            rule.onNodeWithTag(tag).performClick()
            assertEquals(tag, K.COMMON_LINK_UNAVAILABLE, Feedback.message.value)
            Feedback.clear()
        }
    }

    @Test fun `the round buttons open the same links`() {
        show(MapMarks(google = standIn, waze = standIn))
        rule.onNodeWithTag("branch-map-google").performClick()
        rule.onNodeWithTag("branch-map-waze").performClick()
        assertEquals(listOf("https://maps.google.com/?q=1", "https://waze.com/ul?q=1"), opened)
    }

    @Test fun `one approved mark makes only that button round, the other keeps its word`() {
        show(MapMarks(google = null, waze = standIn))
        assertEquals(listOf(english("branch.mapsGoogle")), text("branch-map-google"))
        assertNull(text("branch-map-waze"))
        assertEquals(listOf(english("branch.mapsWaze")), description("branch-map-waze"))
        rule.onNodeWithTag("branch-map-waze").assertWidthIsEqualTo(48.dp)
        assertTrue(rule.onAllNodes(hasTestTag("branch-map-google")).fetchSemanticsNodes().size == 1)
    }
}
