package dev.omni.pilot.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.theme.Brand
import dev.omni.pilot.ui.theme.LocalBrand
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class ChainLogoTest {
    @get:Rule val rule = createComposeRule()

    @Test fun `under Gold's the logo is a 40 dp picture with no spoken name`() {
        rule.setOmni { ChainLogo() }
        val node = rule.onNodeWithTag("chain-logo", useUnmergedTree = true).fetchSemanticsNode()
        val dp = rule.density.density
        assertEquals(40f * dp, node.boundsInRoot.width, 1f)
        assertEquals(40f * dp, node.boundsInRoot.height, 1f)
        assertNull(node.config.getOrNull(SemanticsProperties.ContentDescription))
    }

    @Test fun `under GymBro there is no logo`() {
        rule.setOmni { CompositionLocalProvider(LocalBrand provides Brand.gymbro) { ChainLogo() } }
        assertEquals(0, rule.onAllNodesWithTag("chain-logo", useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    @Test fun `outside OmniTheme the look is GymBro, so no company's badge shows`() {
        rule.setContent { ChainLogo() }
        assertEquals(0, rule.onAllNodesWithTag("chain-logo", useUnmergedTree = true).fetchSemanticsNodes().size)
    }
}
