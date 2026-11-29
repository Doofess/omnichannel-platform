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
import dev.omni.pilot.ui.glass.LocalGlassMode
import dev.omni.pilot.ui.glass.rememberGlassMode

@Suppress("EnumEntryName")
enum class ThemePreference { light, dark, system }

val LocalOmniColors: ProvidableCompositionLocal<OmniColors> = staticCompositionLocalOf { Tokens.light }

/**
 * The look on show, provided by [OmniTheme]: what belongs to the organization (its logo) follows it. Outside a theme it is
 * GymBro's, so a composition without [OmniTheme] never shows another company's logo.
 */
val LocalBrand: ProvidableCompositionLocal<Brand> = staticCompositionLocalOf { Brand.gymbro }

/** Whether the dark tokens are on show (the preference and the device setting already resolved by [OmniTheme]). */
@Composable
fun isDarkTheme(): Boolean = LocalOmniColors.current.bg == Tokens.dark.bg

@Composable
fun OmniTheme(
    preference: ThemePreference,
    layoutDirection: LayoutDirection,
    brand: Brand = Brand.golds,
    content: @Composable () -> Unit,
) {
    val dark = when (preference) {
        ThemePreference.light -> false
        ThemePreference.dark -> true
        ThemePreference.system -> isSystemInDarkTheme()
    }
    val colors = Tokens.colors(brand, dark)
    CompositionLocalProvider(
        LocalLayoutDirection provides layoutDirection,
        LocalOmniColors provides colors,
        LocalBrand provides brand,
        LocalGlassMode provides rememberGlassMode(),
    ) {
        MaterialTheme(colorScheme = colors.toColorScheme(dark), typography = Typography(), content = content)
    }
}
