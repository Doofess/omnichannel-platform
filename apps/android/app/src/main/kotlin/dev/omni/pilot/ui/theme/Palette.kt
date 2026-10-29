package dev.omni.pilot.ui.theme

import androidx.compose.ui.graphics.Color

/** The personal colour swatches, mirrored from packages/client-core theme. An unknown key draws as graphite. */
object Palette {
    /** A block is drawn as this share of its swatch, with a solid bar on the leading edge. */
    const val BLOCK_TINT = 0.16f

    private val light = mapOf(
        "blue" to Color(0xFF2B8FD0), "teal" to Color(0xFF00856A), "violet" to Color(0xFF6A4BB5),
        "orange" to Color(0xFFD55E00), "berry" to Color(0xFF8E3A7E), "graphite" to Color(0xFF5F6368),
    )
    private val dark = mapOf(
        "blue" to Color(0xFF8FD0F5), "teal" to Color(0xFF2FC9A0), "violet" to Color(0xFFB39CF0),
        "orange" to Color(0xFFF08A4B), "berry" to Color(0xFFD38BC6), "graphite" to Color(0xFFA8ADB3),
    )

    fun swatch(key: String, dark: Boolean): Color {
        val m = if (dark) Palette.dark else light
        return m[key] ?: m.getValue("graphite")
    }
}
