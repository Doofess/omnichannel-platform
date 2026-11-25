package dev.omni.pilot.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RoleWordTest {
    @get:Rule val rule = createComposeRule()

    private fun bounds(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot

    @Test fun `a role word draws its icon before the word`() {
        rule.setOmni(Lang.en) { RoleWord("trainer", "Trainer", Color.Black, MaterialTheme.typography.bodyLarge) }
        rule.onNodeWithTag("role-icon-trainer", useUnmergedTree = true).assertIsDisplayed()
        rule.onNodeWithTag("role-word-trainer", useUnmergedTree = true).assertIsDisplayed()
        assertTrue("icon before the word", bounds("role-icon-trainer").right <= bounds("role-word-trainer").left + 1f)
    }

    @Test fun `in right to left the icon is on the start side, the right`() {
        rule.setOmni(Lang.he) { RoleWord("trainer", "מאמן", Color.Black, MaterialTheme.typography.bodyLarge) }
        assertTrue("icon before the word in reading order", bounds("role-icon-trainer").left >= bounds("role-word-trainer").right - 1f)
    }

    @Test fun `an unknown role and a member draw the word alone`() {
        rule.setOmni(Lang.en) {
            RoleWord("member", "Member", Color.Black, MaterialTheme.typography.bodyLarge)
            RoleWord("janitor", "Janitor", Color.Black, MaterialTheme.typography.bodyLarge)
        }
        assertEquals(0, rule.onAllNodesWithTag("role-icon-member", useUnmergedTree = true).fetchSemanticsNodes().size)
        assertEquals(0, rule.onAllNodesWithTag("role-icon-janitor", useUnmergedTree = true).fetchSemanticsNodes().size)
        rule.onNodeWithTag("role-word-member", useUnmergedTree = true).assertIsDisplayed()
        rule.onNodeWithTag("role-word-janitor", useUnmergedTree = true).assertIsDisplayed()
    }

    @Test fun `a role line keeps each icon with its word`() {
        val roles = listOf("trainer" to "Trainer", "consultant" to "Consultant", "receptionist" to "Receptionist", "manager" to "Manager")
        rule.setOmni(Lang.en) {
            Box(Modifier.width(200.dp)) { RoleLine(roles, Color.Black, MaterialTheme.typography.bodyLarge) }
        }
        val lines = mutableSetOf<Float>()
        for ((r, _) in roles) {
            val icon = bounds("role-icon-$r")
            val word = bounds("role-word-$r")
            rule.onNodeWithTag("role-word-$r", useUnmergedTree = true).assertIsDisplayed()
            val mid = (icon.top + icon.bottom) / 2
            assertTrue("$r icon $icon is on the line of its word $word", mid >= word.top - 1f && mid <= word.bottom + 1f)
            lines += word.top
        }
        assertTrue("four roles wrap onto more than one line at 200 dp", lines.size > 1)
    }

    @Test fun `the icon is not announced`() {
        rule.setOmni(Lang.en) { RoleWord("manager", "Manager", Color.Black, MaterialTheme.typography.bodyLarge) }
        val node = rule.onNodeWithTag("role-icon-manager", useUnmergedTree = true).fetchSemanticsNode()
        assertEquals(null, node.config.getOrNull(SemanticsProperties.ContentDescription))
    }

    @Test fun `a role line is one node that reads the words`() {
        rule.setOmni(Lang.en) {
            RoleLine(
                listOf("trainer" to "Trainer", "consultant" to "Consultant"), Color.Black, MaterialTheme.typography.bodyLarge,
                Modifier.testTag("line"),
            )
        }
        val texts = rule.onNodeWithTag("line").fetchSemanticsNode().config.getOrNull(SemanticsProperties.Text)!!.map { it.text }
        assertEquals(listOf("Trainer", "·", "Consultant"), texts)
    }

    @Test fun `a role line puts the same space before and after the separator`() {
        val roles = listOf("trainer" to "Trainer", "consultant" to "Consultant")
        rule.setOmni(Lang.en) { Box(Modifier.width(400.dp)) { RoleLine(roles, Color.Black, MaterialTheme.typography.bodyLarge) } }
        val before = bounds("role-separator-trainer").left - bounds("role-word-trainer").right
        val after = bounds("role-icon-consultant").left - bounds("role-separator-trainer").right
        assertTrue("a space before the separator, $before", before > 2f)
        assertTrue("the gaps are equal: before $before, after $after", kotlin.math.abs(before - after) <= 1.5f)
    }

    @Test fun `an unmerged role line is read as part of a merging parent`() {
        rule.setOmni(Lang.en) {
            Box(Modifier.semantics(mergeDescendants = true) {}.testTag("parent")) {
                RoleLine(
                    listOf("trainer" to "Trainer", "consultant" to "Consultant"), Color.Black, MaterialTheme.typography.bodyLarge,
                    merge = false,
                )
            }
        }
        val texts = rule.onNodeWithTag("parent").fetchSemanticsNode().config.getOrNull(SemanticsProperties.Text)!!.map { it.text }
        assertEquals(listOf("Trainer", "·", "Consultant"), texts)
    }
}
