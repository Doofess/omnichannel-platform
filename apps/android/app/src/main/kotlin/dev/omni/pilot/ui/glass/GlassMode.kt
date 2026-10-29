package dev.omni.pilot.ui.glass

import android.animation.ValueAnimator
import android.app.UiModeManager
import android.content.Context
import android.os.Build
import android.view.WindowManager
import android.view.accessibility.AccessibilityManager
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import java.util.function.Consumer

/** How floating parts draw (D211, D275): blurred backdrop, a mostly opaque tint, or fully opaque. */
enum class GlassMode { Blur, Translucent, Solid }

fun resolveGlassMode(sdk: Int, crossWindowBlurEnabled: Boolean, highContrast: Boolean): GlassMode = when {
    highContrast -> GlassMode.Solid
    sdk >= 31 && crossWindowBlurEnabled -> GlassMode.Blur
    else -> GlassMode.Translucent
}

/** False when the user turned animations off (reduce motion). */
@Suppress("UNUSED_PARAMETER")
fun motionEnabled(context: Context): Boolean = ValueAnimator.areAnimatorsEnabled()

private fun highContrast(context: Context): Boolean {
    if (Build.VERSION.SDK_INT >= 36) {
        val am = context.getSystemService(AccessibilityManager::class.java)
        if (am != null && am.isHighContrastTextEnabled) return true
    }
    if (Build.VERSION.SDK_INT >= 34) {
        val ui = context.getSystemService(UiModeManager::class.java)
        if (ui != null && ui.contrast >= 0.5f) return true
    }
    return false
}

/** The mode for this device right now; the blur switch follows battery saver and the user's settings live. */
@Composable
fun rememberGlassMode(): GlassMode {
    val context = LocalContext.current
    var blurOn by remember { mutableStateOf(false) }
    if (Build.VERSION.SDK_INT >= 31) {
        DisposableEffect(context) {
            val wm = context.getSystemService(WindowManager::class.java)
            blurOn = wm.isCrossWindowBlurEnabled
            val listener = Consumer<Boolean> { blurOn = it }
            wm.addCrossWindowBlurEnabledListener(context.mainExecutor, listener)
            onDispose { wm.removeCrossWindowBlurEnabledListener(listener) }
        }
    }
    return resolveGlassMode(Build.VERSION.SDK_INT, blurOn, highContrast(context))
}
