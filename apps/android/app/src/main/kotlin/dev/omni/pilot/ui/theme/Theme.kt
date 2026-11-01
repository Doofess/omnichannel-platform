package dev.omni.pilot.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection

@Suppress("EnumEntryName")
enum class ThemePreference { light, dark, system }

val LocalOmniColors: ProvidableCompositionLocal<OmniColors> = staticCompositionLocalOf { Tokens.light }

@Composable
fun OmniTheme(
    preference: ThemePreference,
    layoutDirection: LayoutDirection,
    content: @Composable () -> Unit,
) {
    val dark = when (preference) {
        ThemePreference.light -> false
        ThemePreference.dark -> true
        ThemePreference.system -> isSystemInDarkTheme()
    }
    val colors = if (dark) Tokens.dark else Tokens.light
    CompositionLocalProvider(
        LocalLayoutDirection provides layoutDirection,
        LocalOmniColors provides colors,
    ) {
        MaterialTheme(colorScheme = colors.toColorScheme(dark), typography = Typography(), content = content)
    }
}
