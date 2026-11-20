package dev.omni.pilot.appointments

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.Density
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.AppointmentTypeKind
import dev.omni.pilot.api.model.Key
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class ColourWindowTest {
    @get:Rule val rule = createComposeRule()

    private fun show(selected: Key?, inherited: Key?, onPick: (Key?) -> Unit = {}) =
        rule.setOmni { ColourWindow(title = "t", selected = selected, inherited = inherited, onPick = onPick, onDismiss = {}) }

    @Test fun `default is checked when the colour is inherited`() {
        show(selected = null, inherited = Key.BERRY)
        rule.onNodeWithTag("colour-default").assertIsSelected()
        rule.onNodeWithTag("colour-orange").assertIsNotSelected()
    }

    @Test fun `an own colour is the checked swatch`() {
        show(selected = Key.ORANGE, inherited = Key.BERRY)
        rule.onNodeWithTag("colour-default").assertIsNotSelected()
        rule.onNodeWithTag("colour-orange").assertIsSelected()
    }

    @Test fun `default names the inherited colour`() {
        show(selected = null, inherited = Key.BERRY)
        rule.onNodeWithTag("colour-default").assertTextContains(
            hebrew(K.COLOUR_DEFAULT_NAMED, "name" to hebrew(K.COLOUR_NAME_BERRY)), substring = true,
        )
        rule.onNodeWithTag("colour-default-dot", useUnmergedTree = true).assertExists()
    }

    @Test fun `an unknown inherited colour shows the plain default and no dot`() {
        show(selected = null, inherited = null)
        rule.onNodeWithTag("colour-default").assertTextContains(hebrew(K.COLOUR_DEFAULT), substring = true)
        rule.onNodeWithTag("colour-default-dot", useUnmergedTree = true).assertDoesNotExist()
    }

    @Test fun `rows are radio buttons at least 48 dp`() {
        show(selected = null, inherited = Key.BLUE)
        for (tag in listOf("colour-default") + COLOUR_CHOICES.map { "colour-${it.value}" }) {
            rule.onNodeWithTag(tag).assertHeightIsAtLeast(48.dp)
            rule.onNodeWithTag(tag).assert(SemanticsMatcher("is a radio button") { it.config.getOrNull(SemanticsProperties.Role) == Role.RadioButton })
        }
        rule.onNodeWithTag("colour-choices").assertExists()
    }

    @Test fun `picking a swatch and default hand the key and null on`() {
        val picked = mutableListOf<Key?>()
        show(selected = null, inherited = Key.BERRY) { picked += it }
        rule.onNodeWithTag("colour-teal").performClick()
        rule.onNodeWithTag("colour-default").performClick()
        assertEquals(listOf<Key?>(Key.TEAL, null), picked)
    }

    @Test fun listsDefaultAndElevenColours() {
        show(selected = null, inherited = null)
        assertEquals(11, COLOUR_CHOICES.size)
        assertEquals(
            listOf("blue", "navy", "petrol", "teal", "green", "brown", "orange", "pink", "berry", "violet", "graphite"),
            COLOUR_CHOICES.map { it.value },
        )
        rule.onNodeWithTag("colour-default").assertExists()
        for (key in COLOUR_CHOICES) {
            rule.onNodeWithTag("colour-${key.value}").assertExists()
        }
        assertEquals(11, COLOUR_CHOICES.map { colourNameKey(it) }.toSet().size)
    }

    @Test fun traineeDefaultLabelHasNoDot() {
        rule.setOmni {
            ColourWindow(title = "t", selected = null, inherited = Key.BERRY, onPick = {}, onDismiss = {}, defaultLabel = "By session type")
        }
        rule.onNodeWithTag("colour-default").assertTextContains("By session type", substring = true)
        rule.onNodeWithTag("colour-default-dot", useUnmergedTree = true).assertDoesNotExist()
        rule.onNodeWithTag("colour-default").assertIsSelected()
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun elevenFitAtLargeFont() {
        rule.setOmni {
            val d = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(d.density, fontScale = 1.3f)) {
                Box(Modifier.width(360.dp)) {
                    ColourWindow(title = "t", selected = null, inherited = Key.BLUE, onPick = {}, onDismiss = {})
                }
            }
        }
        for (key in COLOUR_CHOICES) {
            val tag = "colour-${key.value}"
            rule.onNodeWithTag(tag).assertExists()
            rule.onNodeWithTag(tag).performScrollTo()
            rule.onNodeWithTag(tag).assertHeightIsAtLeast(48.dp)
        }
        rule.onNodeWithTag("colour-graphite").assertIsDisplayed()
    }

    @Test fun `defaultColourKey per kind`() {
        assertEquals(Key.BLUE, defaultColourKey(AppointmentTypeKind.TRAINER_SESSION))
        assertEquals(Key.TEAL, defaultColourKey(AppointmentTypeKind.COUPLES_SESSION))
        assertEquals(Key.BERRY, defaultColourKey(AppointmentTypeKind.CONSULTANT_MEETING))
        assertEquals(Key.GRAPHITE, defaultColourKey(AppointmentTypeKind("something_new")))
    }
}
