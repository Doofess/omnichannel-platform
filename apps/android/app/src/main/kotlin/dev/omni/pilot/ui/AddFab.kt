package dev.omni.pilot.ui

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.FloatingActionButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * The floating add button, as Gmail for Android's compose button (D533, D534): a 56 dp rounded square with 16 dp corners in the
 * soft tone, Material's resting and pressed shadow, and the plus drawn as an outline alone (D445).
 */
@Composable
fun AddFab(onClick: () -> Unit, contentDescription: String, modifier: Modifier = Modifier) {
    val c = LocalOmniColors.current
    FloatingActionButton(
        onClick = onClick,
        modifier = modifier.semantics { this.contentDescription = contentDescription },
        shape = RoundedCornerShape(16.dp),
        containerColor = c.accentSoft,
        contentColor = c.onAccentSoft,
        elevation = FloatingActionButtonDefaults.elevation(),
    ) {
        val plus = AppIcons.outline(AppIcons.Plus)
        Icon(plus, contentDescription = null, modifier = Modifier.drawsIcon("fab-icon", plus))
    }
}
