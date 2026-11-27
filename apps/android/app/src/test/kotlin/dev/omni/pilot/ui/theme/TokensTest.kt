package dev.omni.pilot.ui.theme

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.luminance
import dev.omni.pilot.ui.glass.SCRIM_ALPHA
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
        val scrimmed = Color.Black.copy(alpha = SCRIM_ALPHA).compositeOver(Tokens.dark.bg)
        assertTrue("window against scrim ${ratio(Tokens.dark.raised, scrimmed)}", ratio(Tokens.dark.raised, scrimmed) >= 1.2f)
        assertTrue(ratio(Tokens.dark.muted, Tokens.dark.raised) >= 4.5f)
    }

    @Test fun `light and dark tokens match packages client-core theme`() {
        assertEquals(Color(0xFFFFFFFF), Tokens.light.bg); assertEquals(Color(0xFFF5F5F3), Tokens.light.surface)
        assertEquals(Color(0xFF111111), Tokens.light.text); assertEquals(Color(0xFF595959), Tokens.light.muted)
        assertEquals(Color(0xFFE3E3E0), Tokens.light.border); assertEquals(Color(0xFFFFC800), Tokens.light.accent)
        assertEquals(Color(0xFF111111), Tokens.light.onAccent); assertEquals(Color(0xFFB42318), Tokens.light.danger)
        assertEquals(Color(0xFF067647), Tokens.light.success)
        assertEquals(Color(0xFF1F1F1F), Tokens.dark.bg); assertEquals(Color(0xFF2A2A2A), Tokens.dark.surface)
        assertEquals(Color(0xFFF5F5F5), Tokens.dark.text); assertEquals(Color(0xFFA6A6A6), Tokens.dark.muted)
        assertEquals(Color(0xFF3D3D3D), Tokens.dark.border); assertEquals(Color(0xFFFFC800), Tokens.dark.accent)
        assertEquals(Color(0xFF111111), Tokens.dark.onAccent); assertEquals(Color(0xFFFF7A8A), Tokens.dark.danger)
        assertEquals(Color(0xFF47CD89), Tokens.dark.success)
    }

    @Test fun `the material scheme never puts yellow under white text`() {
        for ((c, dark) in listOf(Tokens.light to false, Tokens.dark to true)) {
            val s = c.toColorScheme(dark)
            assertEquals(c.onAccent, s.onPrimary); assertEquals(c.accent, s.primary)
        }
    }

    @Test fun `the soft tone of the buttons mirrors client-core (D533)`() {
        assertEquals(Color(0xFFFFE48A), Tokens.light.accentSoft); assertEquals(Color(0xFF111111), Tokens.light.onAccentSoft)
        assertEquals(Color(0xFF4A3D00), Tokens.dark.accentSoft); assertEquals(Color(0xFFFFE48A), Tokens.dark.onAccentSoft)
        assertEquals(Color(0xFFCCCCC8), Tokens.gymbroLight.accentSoft); assertEquals(Color(0xFF111111), Tokens.gymbroLight.onAccentSoft)
        assertEquals(Color(0xFF575757), Tokens.gymbroDark.accentSoft); assertEquals(Color(0xFFF5F5F5), Tokens.gymbroDark.onAccentSoft)
    }

    @Test fun `the GymBro tokens change only the accent pair and the soft pair`() {
        assertEquals(Color(0xFF111111), Tokens.gymbroLight.accent); assertEquals(Color(0xFFFFFFFF), Tokens.gymbroLight.onAccent)
        assertEquals(Color(0xFFF5F5F5), Tokens.gymbroDark.accent); assertEquals(Color(0xFF111111), Tokens.gymbroDark.onAccent)
        assertEquals(Tokens.light, Tokens.gymbroLight.copy(accent = Tokens.light.accent, onAccent = Tokens.light.onAccent, accentSoft = Tokens.light.accentSoft, onAccentSoft = Tokens.light.onAccentSoft))
        assertEquals(Tokens.dark, Tokens.gymbroDark.copy(accent = Tokens.dark.accent, onAccent = Tokens.dark.onAccent, accentSoft = Tokens.dark.accentSoft, onAccentSoft = Tokens.dark.onAccentSoft))
        assertEquals(Tokens.light, Tokens.colors(Brand.golds, false)); assertEquals(Tokens.dark, Tokens.colors(Brand.golds, true))
        assertEquals(Tokens.gymbroLight, Tokens.colors(Brand.gymbro, false)); assertEquals(Tokens.gymbroDark, Tokens.colors(Brand.gymbro, true))
    }
}
