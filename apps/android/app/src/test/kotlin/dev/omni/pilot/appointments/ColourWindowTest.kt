package dev.omni.pilot.appointments

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.text.TextLayoutResult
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
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.robolectric.RuntimeEnvironment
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
        // The dialog is a platform window with its own view, so a LocalDensity override never reaches it: the scale is set on
        // the device configuration instead (the screen width comes from the qualifiers above).
        RuntimeEnvironment.setFontScale(1.3f)
        rule.setOmni { ColourWindow(title = "t", selected = null, inherited = Key.BLUE, onPick = {}, onDismiss = {}) }
        val rows = listOf("colour-default" to hebrew(K.COLOUR_DEFAULT_NAMED, "name" to hebrew(colourNameKey(Key.BLUE)))) +
            COLOUR_CHOICES.map { "colour-${it.value}" to hebrew(colourNameKey(it)) }
        assertEquals(12, rows.size)
        for ((tag, text) in rows) {
            rule.onNodeWithTag(tag).assertExists()
            rule.onNodeWithTag(tag).performScrollTo()
            rule.onNodeWithTag(tag).assertHeightIsAtLeast(48.dp)
            val layout = layoutOf(tag, text)
            assertEquals("$tag runs at font scale 1.3", 1.3f, layout.layoutInput.density.fontScale, 0.001f)
            assertFalse("$tag label is clipped (${layout.size.width}px wide)", layout.hasVisualOverflow)
            assertTrue("$tag label is ellipsised", (0 until layout.lineCount).none { layout.isLineEllipsized(it) })
        }
        rule.onNodeWithTag("colour-graphite").assertIsDisplayed()
    }

    private fun layoutOf(tag: String, text: String): TextLayoutResult {
        val node = rule.onNode(hasText(text) and hasAnyAncestor(hasTestTag(tag)), useUnmergedTree = true).fetchSemanticsNode()
        val out = mutableListOf<TextLayoutResult>()
        node.config[SemanticsActions.GetTextLayoutResult].action?.invoke(out)
        return out.first()
    }

    @Test fun `defaultColourKey per kind`() {
        assertEquals(Key.BLUE, defaultColourKey(AppointmentTypeKind.TRAINER_SESSION))
        assertEquals(Key.TEAL, defaultColourKey(AppointmentTypeKind.COUPLES_SESSION))
        assertEquals(Key.BERRY, defaultColourKey(AppointmentTypeKind.CONSULTANT_MEETING))
        assertEquals(Key.GRAPHITE, defaultColourKey(AppointmentTypeKind("something_new")))
    }
}
