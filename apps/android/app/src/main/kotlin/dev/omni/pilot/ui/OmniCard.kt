package dev.omni.pilot.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.unit.dp
import dev.omni.pilot.ui.theme.LocalOmniColors

/** An opaque surface card, 12 dp corners, a light shadow, and press depth when it is tappable. */
@Composable
fun OmniCard(onClick: (() -> Unit)?, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val c = LocalOmniColors.current
    val shape = RoundedCornerShape(12.dp)
    val tap = if (onClick != null) Modifier.pressable(onClick) else Modifier
    Box(modifier.then(tap).shadow(2.dp, shape).clip(shape).background(c.surface)) { content() }
}
