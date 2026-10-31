package dev.omni.pilot.ui.theme

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.luminance
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TokensTest {
    private fun ratio(a: Color, b: Color): Float {
        val (hi, lo) = listOf(a.luminance(), b.luminance()).sortedDescending()
        return (hi + 0.05f) / (lo + 0.05f)
    }

    @Test fun `danger reads as an error colour with at least 4-5 to 1 on every dark and light surface`() {
        for (c in listOf(Tokens.light, Tokens.dark)) {
            for (surface in listOf(c.bg, c.surface, c.raised)) {
                assertTrue("danger on $surface is ${ratio(c.danger, surface)}", ratio(c.danger, surface) >= 4.5f)
            }
        }
    }

    @Test fun `a dark window is lighter than the page, a light one is unchanged`() {
        assertEquals(Tokens.light.bg, Tokens.light.raised)
        assertTrue(Tokens.dark.raised.luminance() > Tokens.dark.bg.luminance())
        // the 40% scrim over the dark page
        val scrimmed = Color.Black.copy(alpha = 0.4f).compositeOver(Tokens.dark.bg)
        assertTrue("window against scrim ${ratio(Tokens.dark.raised, scrimmed)}", ratio(Tokens.dark.raised, scrimmed) >= 1.2f)
        assertTrue(ratio(Tokens.dark.muted, Tokens.dark.raised) >= 4.5f)
    }

    @Test fun `light and dark tokens match packages client-core theme except the dark danger`() {
        assertEquals(Color(0xFFFFFFFF), Tokens.light.bg); assertEquals(Color(0xFFF5F5F3), Tokens.light.surface)
        assertEquals(Color(0xFF111111), Tokens.light.text); assertEquals(Color(0xFF595959), Tokens.light.muted)
        assertEquals(Color(0xFFE3E3E0), Tokens.light.border); assertEquals(Color(0xFFFFC800), Tokens.light.accent)
        assertEquals(Color(0xFF111111), Tokens.light.onAccent); assertEquals(Color(0xFFB42318), Tokens.light.danger)
        assertEquals(Color(0xFF067647), Tokens.light.success)
        assertEquals(Color(0xFF0B0B0B), Tokens.dark.bg); assertEquals(Color(0xFF171717), Tokens.dark.surface)
        assertEquals(Color(0xFFF5F5F5), Tokens.dark.text); assertEquals(Color(0xFFA6A6A6), Tokens.dark.muted)
        assertEquals(Color(0xFF2C2C2C), Tokens.dark.border); assertEquals(Color(0xFFFFC800), Tokens.dark.accent)
        assertEquals(Color(0xFF111111), Tokens.dark.onAccent); assertEquals(Color(0xFFFF7A8A), Tokens.dark.danger) // client-core keeps F97066; see task-8 report
        assertEquals(Color(0xFF47CD89), Tokens.dark.success)
    }

    @Test fun `the material scheme never puts yellow under white text`() {
        for ((c, dark) in listOf(Tokens.light to false, Tokens.dark to true)) {
            val s = c.toColorScheme(dark)
            assertEquals(c.onAccent, s.onPrimary); assertEquals(c.accent, s.primary)
        }
    }
}
