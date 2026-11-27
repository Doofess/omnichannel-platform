package dev.omni.pilot.ui

import androidx.compose.ui.platform.testTag
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.glass.TitleIconName
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class AddFabTest {
    @get:Rule val rule = createComposeRule()

    @Test fun `the add button is a 56 dp square`() {
        rule.setOmni { AddFab(onClick = {}, contentDescription = "Add", modifier = Modifier.testTag("fab")) }
        rule.onNodeWithTag("fab").assertWidthIsEqualTo(56.dp).assertHeightIsEqualTo(56.dp)
    }

    @Test fun `a screen reader reads its description and a click calls onClick`() {
        var clicks = 0
        rule.setOmni { AddFab(onClick = { clicks++ }, contentDescription = "Add") }
        rule.onNodeWithContentDescription("Add").performClick()
        assertEquals(1, clicks)
    }

    @Test fun `the plus is the outline alone, with no tone square behind it`() {
        rule.setOmni { AddFab(onClick = {}, contentDescription = "Add") }
        assertEquals("PlusOutline", rule.onNodeWithTag("fab-icon", useUnmergedTree = true).fetchSemanticsNode().config[TitleIconName])
    }
}
