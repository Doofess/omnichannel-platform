package dev.omni.pilot.branch.edit

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.StaffCard
import dev.omni.pilot.branch.BranchFixtures
import dev.omni.pilot.branch.edit.EditFixtures.cardAnswer
import dev.omni.pilot.branch.edit.EditFixtures.cardPath
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import java.util.concurrent.CopyOnWriteArrayList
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
class VisibilityScreenTest {
    @get:Rule val rule = createComposeRule()
    private lateinit var h: EditHarness
    private val saved = CopyOnWriteArrayList<StaffCard>()
    private var done = 0
    private var back = 0
    private val path get() = cardPath() + "/visibility"

    @Before fun start() { h = EditHarness() }
    @After fun stop() { h.close() }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun shown(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
    private fun count(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().size

    private fun cert(id: String, position: Int, hidden: Boolean? = null) =
        BranchFixtures.certificate(id, "Title $id", position = position, version = 2, hidden = hidden)

    private fun card(version: Int = 5, hidden: Boolean = false, certificates: List<String> = listOf(cert("c1", 1))): String =
        BranchFixtures.cardJson(version = version, background = false, certificates = certificates)
            .dropLast(1) + ""","hidden":$hidden,"photo_hidden":false,"background_hidden":false}"""

    private fun show(json: String = card()): VisibilityModel {
        h.fake.on("GET", cardPath(), cardAnswer(json))
        val model = VisibilityModel(h.fake.api, h.acting(ActingRole.vice_manager, "s9", "cards.manage"), "s1", { saved += it }, h.scope)
        rule.setOmni(Lang.he) { VisibilityScreen(model, onDone = { done++ }) }
        rule.waitUntil(5_000) { exists("vis-card") }
        return model
    }

    @Test fun `it shows the note and, for each row, Shown or Hidden`() {
        show(card(hidden = true, certificates = listOf(cert("c1", 1, hidden = false), cert("c2", 2, hidden = true))))
        assertTrue(shown(hebrew("visibility.hiddenNote")))
        assertTrue(shown(hebrew("visibility.card")))
        assertTrue(shown(hebrew("visibility.photo")))
        assertTrue(shown("Title c1"))
        assertTrue(shown("Title c2"))
        assertFalse("this card has no background", exists("vis-background"))
        // card and c2 hidden; photo and c1 shown.
        assertEquals(2, count(hebrew("visibility.hidden")))
        assertEquals(2, count(hebrew("visibility.shown")))
        assertTrue(shown(hebrew("visibility.title") + " · Noa"))
    }

    @Test fun `flipping a switch changes its word`() {
        show()
        rule.onNodeWithTag("vis-photo").performScrollTo().performClick()
        rule.waitUntil(5_000) { count(hebrew("visibility.hidden")) == 1 }
        assertEquals(2, count(hebrew("visibility.shown")))
    }

    @Test fun `Apply with nothing changed says so, and with no reason asks for one`() {
        show()
        rule.onNodeWithTag("visibility-apply").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("visibility-unchanged") }
        assertTrue(shown(hebrew("visibility.unchanged")))
        rule.onNodeWithTag("vis-card").performScrollTo().performClick()
        assertFalse(exists("visibility-unchanged"))
        rule.onNodeWithTag("visibility-apply").performScrollTo().performClick()
        rule.waitUntil(5_000) { shown(hebrew("common.reasonRequired")) }
        assertTrue(h.fake.requestsTo("POST", path).isEmpty())
    }

    @Test fun `Apply sends the change with the reason and leaves`() {
        show()
        h.fake.on("POST", path, Answer.ok("""{"card":${card(version = 6, hidden = true)}}"""))
        rule.onNodeWithTag("vis-card").performScrollTo().performClick()
        rule.onNodeWithTag("reason-input").performScrollTo().performTextInput("Left the gym")
        rule.onNodeWithTag("visibility-apply").performScrollTo().performClick()
        rule.waitUntil(5_000) { done == 1 }
        assertEquals("""{"target":"card","hidden":true,"reason":"Left the gym","expected_version":5}""", h.fake.requestsTo("POST", path).single().body)
        assertEquals(listOf(6), saved.map { it.version })
    }

    @Test fun `a conflict shows its text and keeps the switch`() {
        show()
        h.fake.on("POST", path, Answer.problem(409, "VERSION_CONFLICT", "\"current_version\":6"))
        rule.onNodeWithTag("vis-card").performScrollTo().performClick()
        rule.onNodeWithTag("reason-input").performScrollTo().performTextInput("r")
        rule.onNodeWithTag("visibility-apply").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("visibility-error") }
        assertEquals(0, done)
        // The switch is still on: the card word is Hidden.
        assertEquals(1, count(hebrew("visibility.hidden")))
    }

    @Test fun `there is no Back button, Android back is left to the host`() {
        show()
        rule.onNodeWithTag("visibility-back").assertDoesNotExist()
    }

    @Test fun `the reason is starred and a switch row is not`() {
        show()
        rule.onNodeWithTag("reason-input", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("vis-card", useUnmergedTree = true).assertNotStarred()
    }
}
