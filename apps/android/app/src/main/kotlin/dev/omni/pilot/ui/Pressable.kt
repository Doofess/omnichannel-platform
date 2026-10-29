package dev.omni.pilot.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.scale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import dev.omni.pilot.ui.glass.motionEnabled

const val PRESS_SCALE = 0.97f

/** Press depth: scales to 0.97 while pressed, unless animations are off (reduce motion). */
@Composable
fun Modifier.pressDepth(source: InteractionSource): Modifier {
    val pressed by source.collectIsPressedAsState()
    val context = LocalContext.current
    val target = if (pressed && motionEnabled(context)) PRESS_SCALE else 1f
    val s by animateFloatAsState(target, tween(90), label = "press")
    return scale(s)
}

/** A clickable with press depth. */
@Composable
fun Modifier.pressable(onClick: () -> Unit, enabled: Boolean = true, role: Role? = Role.Button): Modifier {
    val source = remember { MutableInteractionSource() }
    return pressDepth(source).clickable(interactionSource = source, indication = null, enabled = enabled, role = role, onClick = onClick)
}
