package dev.omni.pilot.members

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.glass.TitleIconName
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class ChoiceChipTest {
    @get:Rule val rule = createComposeRule()

    @Test fun `the check on a selected chip draws the outline only, on the accent fill`() {
        rule.setOmni { ChoiceChip("Yes", selected = true, tag = "chip", onClick = {}) }
        assertEquals("CheckOutline", rule.onNodeWithTag("chip-icon", useUnmergedTree = true).fetchSemanticsNode().config[TitleIconName])
    }

    @Test fun `an unselected chip shows no check`() {
        rule.setOmni { ChoiceChip("Yes", selected = false, tag = "chip", onClick = {}) }
        rule.onNodeWithTag("chip-icon", useUnmergedTree = true).assertDoesNotExist()
    }
}
