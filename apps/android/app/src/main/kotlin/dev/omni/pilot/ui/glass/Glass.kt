package dev.omni.pilot.ui.glass

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeInput
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.blur.HazeBlurStyle
import dev.chrisbanes.haze.blur.HazeColorEffect
import dev.chrisbanes.haze.blur.hazeBlur
import dev.omni.pilot.ui.theme.LocalOmniColors

val LocalGlassMode: ProvidableCompositionLocal<GlassMode> = staticCompositionLocalOf { GlassMode.Translucent }

/** The backdrop a glass part blurs: the screen content below it, marked with `hazeSource` by its owner. */
val LocalHazeState: ProvidableCompositionLocal<HazeState?> = compositionLocalOf { null }

private const val BLUR_TINT = 0.72f
private const val TRANSLUCENT = 0.94f

/** A floating glass part: blur over [LocalHazeState] (tint 72%), a 94% tint, or opaque, each with a 1 dp hairline. */
@Composable
fun Modifier.glassSurface(shape: Shape): Modifier {
    val c = LocalOmniColors.current
    val haze = LocalHazeState.current
    val base = clip(shape)
    val filled = when (LocalGlassMode.current) {
        GlassMode.Blur ->
            if (haze == null) {
                base.background(c.bg.copy(alpha = TRANSLUCENT))
            } else {
                base.hazeBlur(
                    input = HazeInput.Sources(haze),
                    style = HazeBlurStyle {
                        blurRadius(24.dp)
                        backgroundColor(c.bg)
                        colorEffects(listOf(HazeColorEffect.tint(c.bg.copy(alpha = BLUR_TINT))))
                        fallbackColorEffect(HazeColorEffect.tint(c.bg.copy(alpha = TRANSLUCENT)))
                    },
                )
            }
        GlassMode.Translucent -> base.background(c.bg.copy(alpha = TRANSLUCENT))
        GlassMode.Solid -> base.background(c.surface)
    }
    return filled.border(1.dp, c.border, shape)
}
