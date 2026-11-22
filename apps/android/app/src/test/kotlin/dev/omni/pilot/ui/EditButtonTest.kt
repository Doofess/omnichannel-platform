package dev.omni.pilot.ui

import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class EditButtonTest {
    @get:Rule val rule = createComposeRule()

    @Test fun `EditButton is a 48 dp round accent button with a pencil and only a screen-reader label`() {
        var n = 0
        rule.setOmni(Lang.en) { EditButton("Edit details", onClick = { n++ }, modifier = Modifier.testTag("e")) }
        val button = rule.onNodeWithTag("e")
        button.assertContentDescriptionEquals("Edit details")
        button.assertWidthIsEqualTo(48.dp).assertHeightIsEqualTo(48.dp)
        val node = button.fetchSemanticsNode()
        assertEquals(null, node.config.getOrNull(SemanticsProperties.Text))
        val icon = rule.onNode(hasTestTag("button-icon") and hasAnyAncestor(hasTestTag("e")), useUnmergedTree = true)
            .fetchSemanticsNode().config[dev.omni.pilot.ui.glass.TitleIconName]
        assertEquals("PencilSimpleOutline", icon)
        button.performClick()
        assertEquals(1, n)
    }
}
