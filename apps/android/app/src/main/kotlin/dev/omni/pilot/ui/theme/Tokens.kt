package dev.omni.pilot.ui.theme

import androidx.compose.material3.ColorScheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color

data class OmniColors(
    val bg: Color,
    val surface: Color,
    val text: Color,
    val muted: Color,
    val border: Color,
    val accent: Color,
    val onAccent: Color,
    /** The soft tone every yellow button fills with (D533), under [onAccentSoft]; marks keep [accent]. */
    val accentSoft: Color,
    val onAccentSoft: Color,
    val danger: Color,
    val success: Color,
    /**
     * The tone of a raised panel (a centred window). Light: the page white, unchanged. Dark: one step above the page
     * grey, so a window stands apart from the scrim by tone and not only by its border.
     */
    val raised: Color,
)

/**
 * D143/D144 tokens, mirrored from packages/client-core theme, plus [OmniColors.raised], which only Android has.
 * The dark page is a charcoal grey, not black (D424).
 */
object Tokens {
    val light = OmniColors(
        bg = Color(0xFFFFFFFF), surface = Color(0xFFF5F5F3), text = Color(0xFF111111),
        muted = Color(0xFF595959), border = Color(0xFFE3E3E0), accent = Color(0xFFFFC800),
        onAccent = Color(0xFF111111), accentSoft = Color(0xFFFFE48A), onAccentSoft = Color(0xFF111111),
        danger = Color(0xFFB42318), success = Color(0xFF067647),
        raised = Color(0xFFFFFFFF),
    )
    val dark = OmniColors(
        bg = Color(0xFF1F1F1F), surface = Color(0xFF2A2A2A), text = Color(0xFFF5F5F5),
        muted = Color(0xFFA6A6A6), border = Color(0xFF3D3D3D), accent = Color(0xFFFFC800),
        onAccent = Color(0xFF111111), accentSoft = Color(0xFF4A3D00), onAccentSoft = Color(0xFFFFE48A),
        // Dark danger is a pink-leaning red (hue 353, same in client-core); the earlier F97066 (hue 4) read as orange.
        danger = Color(0xFFFF7A8A), success = Color(0xFF47CD89), raised = Color(0xFF303030),
    )

    /** The GymBro default (D452): today's tokens with a black (dark: near-white) accent in place of yellow, and grey soft-tone buttons (D533). */
    val gymbroLight = light.copy(accent = Color(0xFF111111), onAccent = Color(0xFFFFFFFF), accentSoft = Color(0xFFCCCCC8), onAccentSoft = Color(0xFF111111))
    val gymbroDark = dark.copy(accent = Color(0xFFF5F5F5), onAccent = Color(0xFF111111), accentSoft = Color(0xFF575757), onAccentSoft = Color(0xFFF5F5F5))
}

fun Tokens.colors(brand: Brand, dark: Boolean): OmniColors = when (brand) {
    Brand.golds -> if (dark) Tokens.dark else Tokens.light
    Brand.gymbro -> if (dark) Tokens.gymbroDark else Tokens.gymbroLight
}

fun OmniColors.toColorScheme(dark: Boolean): ColorScheme {
    val base = if (dark) darkColorScheme() else lightColorScheme()
    return base.copy(
        primary = accent,
        onPrimary = onAccent,
        background = bg,
        surface = surface,
        onBackground = text,
        onSurface = text,
        onSurfaceVariant = muted,
        outline = border,
        error = danger,
        onError = if (dark) Color(0xFF0B0B0B) else Color.White,
    )
}
