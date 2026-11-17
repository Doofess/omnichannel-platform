package dev.omni.pilot.ui.glass

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class GlassFabTest {
    @get:Rule val rule = createComposeRule()

    @Test fun `the plus on the accent disc is the outline alone, with no tone square behind it`() {
        rule.setOmni { GlassFab(onClick = {}, contentDescription = "Add") }
        assertEquals("PlusOutline", rule.onNodeWithTag("fab-icon", useUnmergedTree = true).fetchSemanticsNode().config[TitleIconName])
    }
}
