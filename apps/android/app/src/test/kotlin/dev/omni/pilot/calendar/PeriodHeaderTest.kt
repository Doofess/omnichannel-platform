package dev.omni.pilot.calendar

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class PeriodHeaderTest {
    @get:Rule val rule = createComposeRule()

    private fun show(lang: Lang, onPrev: (() -> Unit)? = {}, onNext: (() -> Unit)? = {}, onToday: (() -> Unit)? = {}) {
        rule.setOmni(lang) { PeriodHeader("Week 3", "Earlier", "Later", onPrev, onNext, "ph", onToday = onToday) }
    }

    @Test fun `the arrows sit on the accent fill and draw the outline only`() {
        show(Lang.en)
        for ((tag, icon) in listOf("ph-prev" to "CaretLeftOutline", "ph-next" to "CaretRightOutline")) {
            val drawn = rule.onNode(androidx.compose.ui.test.hasTestTag("button-icon").and(androidx.compose.ui.test.hasAnyAncestor(androidx.compose.ui.test.hasTestTag(tag))), useUnmergedTree = true)
            assertEquals(icon, drawn.fetchSemanticsNode().config[dev.omni.pilot.ui.glass.TitleIconName])
        }
    }

    @Test fun `previous and next carry the labels as descriptions and show no text`() {
        var prev = 0
        show(Lang.en, onPrev = { prev++ })
        for ((tag, label) in listOf("ph-prev" to "Earlier", "ph-next" to "Later")) {
            rule.onNodeWithTag(tag).assert(hasContentDescription(label)).assertHasClickAction()
            assertNull(rule.onNodeWithTag(tag).fetchSemanticsNode().config.getOrNull(SemanticsProperties.Text))
        }
        rule.onNodeWithTag("ph-prev").performClick()
        assertEquals(1, prev)
    }

    @Test fun `without a previous handler there is no previous button and the title stays centred`() {
        show(Lang.en, onPrev = null)
        rule.onNodeWithTag("ph-prev").assertDoesNotExist()
        val header = rule.onNodeWithTag("ph").getBoundsInRoot()
        val title = rule.onNodeWithTag("ph-title").getBoundsInRoot()
        assertEquals((header.left + header.right).value / 2, (title.left + title.right).value / 2, 1f)
    }

    @Test fun `without a next handler there is no next button`() {
        show(Lang.en, onNext = null)
        rule.onNodeWithTag("ph-next").assertDoesNotExist()
    }

    @Test fun `today still shows its word`() {
        show(Lang.he)
        rule.onNodeWithTag("ph-today").assertTextContains(hebrew(K.APPOINTMENTS_TODAY))
    }

    @Test fun `previous sits right of the title in Hebrew and left of it in English`() {
        show(Lang.he)
        assertTrue(rule.onNodeWithTag("ph-prev").getBoundsInRoot().left > rule.onNodeWithTag("ph-title").getBoundsInRoot().left)
    }

    @Test fun `previous sits left of the title in English`() {
        show(Lang.en)
        assertTrue(rule.onNodeWithTag("ph-prev").getBoundsInRoot().left < rule.onNodeWithTag("ph-title").getBoundsInRoot().left)
    }
}
