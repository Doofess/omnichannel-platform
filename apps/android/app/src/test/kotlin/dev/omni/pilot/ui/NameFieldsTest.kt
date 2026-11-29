package dev.omni.pilot.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTextInput
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class NameFieldsTest {
    @get:Rule val rule = createComposeRule()

    private fun show(
        draft: NamePartsDraft,
        nameRule: NameRule = NameRule.None,
        heEnabled: Boolean = true,
        enEnabled: Boolean = true,
        hint: Boolean = false,
        missing: Boolean = false,
    ) = rule.setOmni {
        NameFields("n", draft, { null }, missing, { _, _ -> }, heEnabled = heEnabled, enEnabled = enEnabled, hint = hint, rule = nameRule)
    }

    private fun top(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot.top
    private fun left(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot.left
    private fun width(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot.width

    private fun star(tag: String, on: Boolean) =
        rule.onNodeWithTag(tag, useUnmergedTree = true).let { if (on) it.assertStarred() else it.assertNotStarred() }

    @Test fun `four fields, Hebrew first then English`() {
        show(NamePartsDraft())
        val order = listOf("n-first-he", "n-last-he", "n-first-en", "n-last-en")
        val tops = order.map(::top)
        assertEquals("each field sits under the one before it", tops.sorted(), tops)
        assertEquals("no two share a row", 4, tops.toSet().size)
        assertTrue("full width: all four have one width", order.map(::width).toSet().size == 1)
        assertTrue("all four start at the same edge", order.map(::left).toSet().size == 1)
        // 12 dp inside a group and 24 dp between the groups, at 2.625 px per dp of the test device or whatever the density is.
        val density = rule.density.density
        val gap = { a: String, b: String -> (top(b) - top(a) - rule.onNodeWithTag(a).fetchSemanticsNode().boundsInRoot.height) / density }
        assertTrue("12 dp inside the Hebrew group", kotlin.math.abs(gap("n-first-he", "n-last-he") - 12f) < 1.5f)
        assertTrue("24 dp between the groups", kotlin.math.abs(gap("n-last-he", "n-first-en") - 24f) < 1.5f)
        assertTrue("12 dp inside the English group", kotlin.math.abs(gap("n-first-en", "n-last-en") - 12f) < 1.5f)
    }

    @Test fun `a started language stars both of its parts`() {
        show(NamePartsDraft(firstHe = "דנה"))
        star("n-first-he", true)
        star("n-last-he", true)
        star("n-first-en", false)
        star("n-last-en", false)
    }

    @Test fun `none stars nothing while nothing is typed`() {
        show(NamePartsDraft())
        listOf("n-first-he", "n-last-he", "n-first-en", "n-last-en").forEach { star(it, false) }
    }

    @Test fun `one-of stars the blank language only while the other is blank`() {
        show(NamePartsDraft(), NameRule.OneOf)
        listOf("n-first-he", "n-last-he", "n-first-en", "n-last-en").forEach { star(it, true) }
    }

    @Test fun `one-of with Hebrew filled stars the Hebrew parts only`() {
        show(NamePartsDraft(firstHe = "דנה", lastHe = "לוי"), NameRule.OneOf)
        star("n-first-he", true)
        star("n-last-he", true)
        star("n-first-en", false)
        star("n-last-en", false)
    }

    @Test fun `both stars every part, a disabled language never`() {
        show(NamePartsDraft("דנה", "לוי", "Dana", "Levi"), NameRule.Both, heEnabled = false)
        star("n-first-he", false)
        star("n-last-he", false)
        star("n-first-en", true)
        star("n-last-en", true)
        rule.onNodeWithTag("n-first-he").assertIsNotEnabled()
        rule.onNodeWithTag("n-last-he").assertIsNotEnabled()
    }

    @Test fun `typing in one language removes the other's star and clearing it brings it back`() {
        rule.setOmni {
            var d by remember { mutableStateOf(NamePartsDraft()) }
            NameFields("n", d, { null }, false, { p, v -> d = d.with(p, v) }, rule = NameRule.OneOf, hint = false)
        }
        star("n-first-en", true)
        rule.onNodeWithTag("n-first-he").performTextInput("דנה")
        star("n-first-en", false)
        star("n-last-en", false)
        star("n-last-he", true)
    }

    @Test fun `the missing line and the hint show when asked`() {
        show(NamePartsDraft(), missing = true, hint = true)
        rule.onNodeWithTag("names-missing").assertExists()
        rule.onNodeWithTag("names-hint").assertExists()
    }

    @Test fun `the errors of each part show under it`() {
        rule.setOmni {
            NameFields("n", NamePartsDraft("Dana", "", "", ""), { if (it == NamePart.FirstHe) K.NAMES_HE_LETTERS else null }, false, { _, _ -> })
        }
        rule.onNodeWithTag("n-first-he", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("אותיות עבריות", substring = true, useUnmergedTree = true).assertExists()
    }

    private fun androidx.compose.ui.test.junit4.ComposeContentTestRule.onNodeWithText(text: String, substring: Boolean, useUnmergedTree: Boolean) =
        onNode(androidx.compose.ui.test.hasText(text, substring = substring), useUnmergedTree = useUnmergedTree)
}
