package dev.omni.pilot.ui.theme

import androidx.compose.ui.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Test

class PaletteTest {
    @Test fun `light and dark swatches match client-core theme`() {
        val light = mapOf("blue" to 0xFF2B8FD0, "teal" to 0xFF00856A, "violet" to 0xFF6A4BB5, "orange" to 0xFFD55E00, "berry" to 0xFF8E3A7E, "graphite" to 0xFF5F6368)
        val dark = mapOf("blue" to 0xFF8FD0F5, "teal" to 0xFF2FC9A0, "violet" to 0xFFB39CF0, "orange" to 0xFFF08A4B, "berry" to 0xFFD38BC6, "graphite" to 0xFFA8ADB3)
        for ((k, v) in light) assertEquals("light $k", Color(v), Palette.swatch(k, dark = false))
        for ((k, v) in dark) assertEquals("dark $k", Color(v), Palette.swatch(k, dark = true))
        assertEquals(0.16f, Palette.BLOCK_TINT)
    }

    @Test fun `unknown key is graphite`() {
        assertEquals(Palette.swatch("graphite", false), Palette.swatch("pink", false))
        assertEquals(Palette.swatch("graphite", true), Palette.swatch("", true))
    }
}
