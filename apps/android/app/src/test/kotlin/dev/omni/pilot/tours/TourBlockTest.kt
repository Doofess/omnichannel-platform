package dev.omni.pilot.tours

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Tour
import dev.omni.pilot.appointments.staff.ToursFixtures
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h1400dp")
class TourBlockTest {
    @get:Rule val rule = createComposeRule()

    private fun tour(guest: Pair<String, String>?): Tour =
        OmniJson.json.decodeFromString(Tour.serializer(), ToursFixtures.tour(id = "t1", guest = guest))

    /** A tour block in a 50 dp by 24 dp box, in Hebrew. */
    private fun showBlock(t: Tour, nameOnly: Boolean, fontScale: Float = 1f) = rule.setOmni(Lang.he) {
        val d = LocalDensity.current
        CompositionLocalProvider(LocalDensity provides Density(d.density, fontScale)) {
            Box(Modifier.width(50.dp).height(24.dp)) { TourBlock(t, onClick = {}, nameOnly = nameOnly, modifier = Modifier.width(50.dp).height(24.dp)) }
        }
    }

    private fun line() = rule.onNode(
        hasAnyAncestor(hasTestTag("tour-block-t1")) and SemanticsMatcher.keyIsDefined(SemanticsProperties.Text),
        useUnmergedTree = true,
    )

    @Test fun `in the week grid a tour shows only the guest's first name`() {
        showBlock(tour("גל כהן" to "+972501112222"), nameOnly = true)
        line().assertTextEquals("גל")
    }

    @Test fun `in the day view a tour shows the word and the first name, with no diamond`() {
        showBlock(tour("גל כהן" to "+972501112222"), nameOnly = false)
        line().assertTextEquals("סיור · גל")
    }

    @Test fun `an erased guest shows the word in the week grid`() {
        showBlock(tour(null), nameOnly = true)
        line().assertTextEquals("סיור")
    }

    @Test fun `a name of spaces counts as no name`() {
        showBlock(tour("  " to "+972501112222"), nameOnly = true)
        line().assertTextEquals("סיור")
    }

    @Test fun `the first name ends at a tab or a no-break space as well as at a space`() {
        // A tab and a no-break space, built from their codes so no invisible character sits in this file.
        for (gap in listOf(Char(0x0009), Char(0x00A0))) {
            assertEquals("גל", tour("גל${gap}כהן" to "+972501112222").guestFirstName())
        }
        assertEquals("גל", tour("  גל   כהן " to "+972501112222").guestFirstName())
        assertEquals(null, tour("  " to "+972501112222").guestFirstName())
    }

    @Test fun `the accessible name still says tour`() {
        val t = tour("גל כהן" to "+972501112222")
        showBlock(t, nameOnly = true)
        val time = JerusalemTime.formatRange(t.starts_at, t.ends_at)
        rule.onNodeWithTag("tour-block-t1").assertContentDescriptionEquals(hebrew(K.TOURS_A11Y, "name" to "גל כהן", "time" to time, "giver" to t.giver_name))
    }

    @Test fun `at font scale 1-5 the line stays inside the block`() {
        showBlock(tour("גל כהן" to "+972501112222"), nameOnly = false, fontScale = 1.5f)
        val block = rule.onNodeWithTag("tour-block-t1").getBoundsInRoot()
        val text = line().getBoundsInRoot()
        assertTrue("text $text inside block $block", text.top >= block.top - 0.5.dp && text.bottom <= block.bottom + 0.5.dp)
        val out = mutableListOf<TextLayoutResult>()
        line().fetchSemanticsNode().config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(out)
        assertEquals(1, out.single().lineCount)
    }

    @Test fun `a tour row shows the word and the full name with no diamond`() {
        val t = tour("גל כהן" to "+972501112222")
        rule.setOmni(Lang.he) { TourRow(t, onClick = {}) }
        rule.onNode(
            hasAnyAncestor(hasTestTag("tour-row-t1")) and SemanticsMatcher("has the line") { n ->
                n.config.getOrNull(SemanticsProperties.Text)?.joinToString("") { it.text } == "סיור · גל כהן"
            },
            useUnmergedTree = true,
        ).assertExists()
    }
}
