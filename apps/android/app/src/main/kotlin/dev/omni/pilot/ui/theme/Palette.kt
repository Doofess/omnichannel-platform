package dev.omni.pilot.ui.theme

import androidx.compose.ui.graphics.Color

/** The personal colour swatches, mirrored from packages/client-core theme. An unknown key draws as graphite. */
object Palette {
    /** A block is drawn as this share of its swatch, with a solid bar on the leading edge. */
    const val BLOCK_TINT = 0.16f

    private val light = mapOf(
        "blue" to Color(0xFF2B8FD0), "navy" to Color(0xFF1F2C66), "petrol" to Color(0xFF0B5563), "teal" to Color(0xFF00856A),
        "green" to Color(0xFF22611E), "brown" to Color(0xFF9A6A44), "orange" to Color(0xFFD55E00), "pink" to Color(0xFFD6457A),
        "berry" to Color(0xFF8E3A7E), "violet" to Color(0xFF6A4BB5), "graphite" to Color(0xFF5F6368),
    )
    private val dark = mapOf(
        "blue" to Color(0xFF8FD0F5), "navy" to Color(0xFF6F86E8), "petrol" to Color(0xFF9EE3EE), "teal" to Color(0xFF2FC9A0),
        "green" to Color(0xFF9BE58A), "brown" to Color(0xFFC49A78), "orange" to Color(0xFFF08A4B), "pink" to Color(0xFFC94F86),
        "berry" to Color(0xFFD38BC6), "violet" to Color(0xFFB39CF0), "graphite" to Color(0xFFA8ADB3),
    )

    fun swatch(key: String, dark: Boolean): Color {
        val m = if (dark) Palette.dark else light
        return m[key] ?: m.getValue("graphite")
    }
}
