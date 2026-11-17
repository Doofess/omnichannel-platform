package dev.omni.pilot.ui

import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class ScreenTitleIconTest {
    @get:Rule val rule = createComposeRule()

    private fun icons() = rule.onAllNodesWithTag("title-icon", useUnmergedTree = true).fetchSemanticsNodes().size

    @Test fun `a titled screen with an icon shows it once`() {
        rule.setOmni { Screen(title = "Home", icon = AppIcons.House) {} }
        assertEquals(1, icons())
    }

    @Test fun `a titled lazy screen with an icon shows it once`() {
        rule.setOmni { LazyScreen(title = "Staff", icon = AppIcons.IdentificationBadge) {} }
        assertEquals(1, icons())
    }

    @Test fun `a titled screen without an icon shows none`() {
        rule.setOmni { Screen(title = "Home") {} }
        assertEquals(0, icons())
    }

    @Test fun `a screen without a title shows no icon`() {
        rule.setOmni { Screen(title = null, icon = AppIcons.House) {} }
        assertEquals(0, icons())
    }

    @Test fun `a long title in a narrow width keeps the icon at 24 dp`() {
        rule.setOmni {
            Screen(title = "A very long title that cannot possibly fit on one line of a narrow screen", icon = AppIcons.House, modifier = Modifier.width(160.dp)) {}
        }
        val b = rule.onNodeWithTag("title-icon", useUnmergedTree = true).getUnclippedBoundsInRoot()
        assertEquals(24f, (b.right - b.left).value, 0.5f)
        assertEquals(24f, (b.bottom - b.top).value, 0.5f)
    }
}
