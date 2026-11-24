package dev.omni.pilot.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertContentDescriptionContains
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import dev.omni.pilot.strings.K
import androidx.compose.ui.test.assertContentDescriptionEquals
import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class OmniDropdownTest {
    @get:Rule val rule = createComposeRule()

    private val two = listOf(DropdownOption("a", "Alpha"), DropdownOption("b", "Beta", note = "busy"))
    private val picked = mutableListOf<String>()

    private fun show(options: List<DropdownOption> = two, selected: String? = null, enabled: Boolean = true) = rule.setOmni {
        var now by androidx.compose.runtime.remember { mutableStateOf(selected) }
        OmniDropdown("Label", options, now, { picked += it; now = it }, tag = "dd", enabled = enabled)
    }

    @Test fun `nothing chosen shows choose`() {
        show()
        rule.onNodeWithText(hebrew(K.COMMON_CHOOSE)).assertExists()
    }

    @Test fun `a pick calls back with the id and closes`() {
        show()
        rule.onNodeWithTag("dd").performClick()
        rule.onNodeWithTag("dd-b").assertExists()
        rule.onNodeWithTag("dd-b").performClick()
        assertEquals(listOf("b"), picked)
        rule.onAllNodesWithTag("dd-a").assertCountEquals(0)
        rule.onNodeWithTag("dd").assertContentDescriptionContains("Beta", substring = true)
    }

    @Test fun `a required dropdown with one selected option has no star, with two it has one`() {
        rule.setOmni {
            OmniDropdown("One", listOf(DropdownOption("a", "Alpha")), "a", {}, tag = "fixed", required = true)
            OmniDropdown("Two", two, "a", {}, tag = "open", required = true)
        }
        rule.onNodeWithTag("fixed", useUnmergedTree = true).assertNotStarred()
        rule.onNodeWithTag("fixed").assertContentDescriptionEquals("One, Alpha")
        rule.onNodeWithTag("open", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("open").assertContentDescriptionContains("שדה חובה", substring = true)
    }

    @Test fun `a required dropdown with no options has no star and is not spoken as required`() {
        rule.setOmni { OmniDropdown("Empty", emptyList(), null, {}, tag = "none", required = true) }
        rule.onNodeWithTag("none", useUnmergedTree = true).assertNotStarred()
        val spoken = rule.onNodeWithTag("none").fetchSemanticsNode().config.getOrNull(SemanticsProperties.ContentDescription).orEmpty().joinToString()
        assertTrue(spoken, !spoken.contains("שדה חובה"))
    }

    @Test fun `one option is fixed and opens no menu`() {
        show(options = listOf(DropdownOption("a", "Alpha")), selected = "a")
        rule.onNodeWithTag("dd").performClick()
        rule.onAllNodesWithTag("dd-a").assertCountEquals(0)
        rule.onNodeWithText("Alpha").assertExists()
    }

    @Test fun `disabled opens no menu`() {
        show(enabled = false)
        rule.onNodeWithTag("dd").performClick()
        rule.onAllNodesWithTag("dd-a").assertCountEquals(0)
        rule.onAllNodesWithTag("dd-b").assertCountEquals(0)
    }

    @Test fun `a note is shown on its entry`() {
        show()
        rule.onNodeWithTag("dd").performClick()
        rule.onNodeWithText("busy").assertExists()
    }

    @Test fun `a disabled entry shows its note and cannot be picked`() {
        show(options = listOf(DropdownOption("a", "Alpha"), DropdownOption("b", "Beta", note = "none left", enabled = false)))
        rule.onNodeWithTag("dd").performClick()
        rule.onNodeWithText("none left").assertExists()
        rule.onNodeWithTag("dd-b").performClick()
        assertTrue(picked.isEmpty())
    }

    @Test fun `the field says its label and value`() {
        show(selected = "a")
        val config = rule.onNodeWithTag("dd").fetchSemanticsNode().config
        val said = config[SemanticsProperties.ContentDescription].joinToString(" ")
        assertTrue(said, "Label" in said && "Alpha" in said)
        assertEquals(Role.DropdownList, config[SemanticsProperties.Role])
    }
}
