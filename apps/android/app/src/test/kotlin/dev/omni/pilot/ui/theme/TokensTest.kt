package dev.omni.pilot.ui.theme

import androidx.compose.ui.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Test

class TokensTest {
    @Test fun `light and dark tokens match packages client-core theme`() {
        assertEquals(Color(0xFFFFFFFF), Tokens.light.bg); assertEquals(Color(0xFFF5F5F3), Tokens.light.surface)
        assertEquals(Color(0xFF111111), Tokens.light.text); assertEquals(Color(0xFF595959), Tokens.light.muted)
        assertEquals(Color(0xFFE3E3E0), Tokens.light.border); assertEquals(Color(0xFFFFC800), Tokens.light.accent)
        assertEquals(Color(0xFF111111), Tokens.light.onAccent); assertEquals(Color(0xFFB42318), Tokens.light.danger)
        assertEquals(Color(0xFF067647), Tokens.light.success)
        assertEquals(Color(0xFF0B0B0B), Tokens.dark.bg); assertEquals(Color(0xFF171717), Tokens.dark.surface)
        assertEquals(Color(0xFFF5F5F5), Tokens.dark.text); assertEquals(Color(0xFFA6A6A6), Tokens.dark.muted)
        assertEquals(Color(0xFF2C2C2C), Tokens.dark.border); assertEquals(Color(0xFFFFC800), Tokens.dark.accent)
        assertEquals(Color(0xFF111111), Tokens.dark.onAccent); assertEquals(Color(0xFFF97066), Tokens.dark.danger)
        assertEquals(Color(0xFF47CD89), Tokens.dark.success)
    }

    @Test fun `the material scheme never puts yellow under white text`() {
        for ((c, dark) in listOf(Tokens.light to false, Tokens.dark to true)) {
            val s = c.toColorScheme(dark)
            assertEquals(c.onAccent, s.onPrimary); assertEquals(c.accent, s.primary)
        }
    }
}
