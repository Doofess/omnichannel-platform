package dev.omni.pilot.ui

import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertTextEquals
import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class RequiredMarkTest {
    @get:Rule val rule = createComposeRule()

    private val spoken = "שם, שדה חובה"

    private fun descriptions() = rule.onAllNodes(
        androidx.compose.ui.test.SemanticsMatcher.keyIsDefined(androidx.compose.ui.semantics.SemanticsProperties.ContentDescription), useUnmergedTree = true,
    ).fetchSemanticsNodes().flatMap { it.config[androidx.compose.ui.semantics.SemanticsProperties.ContentDescription] }

    @Test fun `a required heading is read as the label and Required field, and its text keeps the star`() {
        rule.setOmni { RequiredLabel("שם", required = true, modifier = Modifier.testTag("h")) }
        rule.onNodeWithTag("h", useUnmergedTree = true).assertContentDescriptionEquals(spoken)
        rule.onNodeWithTag("h", useUnmergedTree = true).assertTextEquals("שם *")
    }

    @Test fun `a heading that is not required has no content description`() {
        rule.setOmni { RequiredLabel("שם", required = false, modifier = Modifier.testTag("h")) }
        rule.onNodeWithTag("h", useUnmergedTree = true).assert(androidx.compose.ui.test.SemanticsMatcher.keyNotDefined(androidx.compose.ui.semantics.SemanticsProperties.ContentDescription))
    }

    @Test fun `a starred text field has exactly one node reading the label and Required field`() {
        rule.setOmni { OmniTextField("", {}, "שם", modifier = Modifier.testTag("req"), required = true) }
        assertEquals(listOf(spoken), descriptions())
    }

    @Test fun `a disabled or not required text field has no such description`() {
        rule.setOmni {
            OmniTextField("", {}, "שם", modifier = Modifier.testTag("off"), required = true, enabled = false)
            OmniTextField("", {}, "גם", modifier = Modifier.testTag("opt"))
        }
        assertEquals(emptyList<String>(), descriptions())
    }

    @Test fun `a required label is the label, a no-break space and a red star, with no spoken annotation`() {
        val s = requiredLabel("שם", true, Color.Red)
        assertEquals("שם *", s.text)
        assertEquals(1, s.spanStyles.size)
        assertEquals(Color.Red, s.spanStyles[0].item.color)
        assertEquals(3 to 4, s.spanStyles[0].start to s.spanStyles[0].end)
        assertEquals(0, s.getTtsAnnotations(0, s.length).size)
    }

    @Test fun `a label that is not required is the plain label`() {
        val s = requiredLabel("שם", false, Color.Red)
        assertEquals("שם", s.text)
        assertEquals(0, s.spanStyles.size)
        assertEquals(0, s.getTtsAnnotations(0, s.length).size)
    }

    @Test fun `a required text field is starred and a disabled one is not`() {
        rule.setOmni {
            OmniTextField("", {}, "A", modifier = Modifier.testTag("req"), required = true)
            OmniTextField("", {}, "B", modifier = Modifier.testTag("off"), required = true, enabled = false)
            OmniTextField("", {}, "C", modifier = Modifier.testTag("opt"))
        }
        rule.onNodeWithTag("req", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("off", useUnmergedTree = true).assertNotStarred()
        rule.onNodeWithTag("opt", useUnmergedTree = true).assertNotStarred()
    }

    @Test fun `a required dropdown is starred`() {
        rule.setOmni {
            OmniDropdown("Label", listOf(DropdownOption("a", "Alpha"), DropdownOption("b", "Beta")), null, {}, tag = "dd", required = true)
            OmniDropdown("Other", listOf(DropdownOption("a", "Alpha"), DropdownOption("b", "Beta")), null, {}, tag = "dd2", required = true, enabled = false)
        }
        rule.onNodeWithTag("dd", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("dd2", useUnmergedTree = true).assertNotStarred()
        // A screen reader reads the dropdown's description, so the spoken text is there, once: the disabled one has none.
        rule.onAllNodes(hasContentDescription("Label, שדה חובה", substring = true), useUnmergedTree = true).assertCountEquals(1)
    }

    @Test fun `a required birth date is starred and a locked one is not`() {
        rule.setOmni {
            BirthDateField("", {}, "Birth", modifier = Modifier.testTag("b1"), required = true)
            BirthDateField("", {}, "Birth", modifier = Modifier.testTag("b2"), required = true, enabled = false)
        }
        rule.onNodeWithTag("b1", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("b2", useUnmergedTree = true).assertNotStarred()
    }
}
