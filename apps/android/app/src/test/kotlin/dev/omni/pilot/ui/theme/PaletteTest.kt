package dev.omni.pilot.ui.theme

import androidx.compose.ui.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Test

class PaletteTest {
    @Test fun `light and dark swatches match client-core theme`() {
        val light = mapOf(
            "blue" to 0xFF2B8FD0, "navy" to 0xFF1F2C66, "petrol" to 0xFF0B5563, "teal" to 0xFF00856A, "green" to 0xFF22611E,
            "brown" to 0xFF9A6A44, "orange" to 0xFFD55E00, "pink" to 0xFFD6457A, "berry" to 0xFF8E3A7E, "violet" to 0xFF6A4BB5,
            "graphite" to 0xFF5F6368,
        )
        val dark = mapOf(
            "blue" to 0xFF8FD0F5, "navy" to 0xFF6F86E8, "petrol" to 0xFF9EE3EE, "teal" to 0xFF2FC9A0, "green" to 0xFF9BE58A,
            "brown" to 0xFFC49A78, "orange" to 0xFFF08A4B, "pink" to 0xFFC94F86, "berry" to 0xFFD38BC6, "violet" to 0xFFB39CF0,
            "graphite" to 0xFFA8ADB3,
        )
        for ((k, v) in light) assertEquals("light $k", Color(v), Palette.swatch(k, dark = false))
        for ((k, v) in dark) assertEquals("dark $k", Color(v), Palette.swatch(k, dark = true))
        assertEquals(0.16f, Palette.BLOCK_TINT)
    }

    @Test fun `unknown key is graphite`() {
        assertEquals(Palette.swatch("graphite", false), Palette.swatch("plum", false))
        assertEquals(Palette.swatch("graphite", true), Palette.swatch("", true))
    }
}
