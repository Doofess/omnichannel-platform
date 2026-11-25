package dev.omni.pilot.members

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.drawsIcon
import dev.omni.pilot.ui.theme.LocalOmniColors

/** A pick chip (at least 48 dp tall); the chosen one is filled and carries a check mark. */
@Composable
internal fun ChoiceChip(label: String, selected: Boolean, tag: String, enabled: Boolean = true, icon: ImageVector? = null, onClick: () -> Unit) {
    val c = LocalOmniColors.current
    Surface(
        modifier = Modifier.defaultMinSize(minHeight = 48.dp)
            .selectable(selected = selected, enabled = enabled, role = Role.RadioButton, onClick = onClick)
            .alpha(if (enabled) 1f else 0.6f)
            .testTag(tag),
        shape = RoundedCornerShape(24.dp),
        color = if (selected) c.accent else c.bg,
        border = BorderStroke(2.dp, if (selected) c.text else c.border),
    ) {
        Row(Modifier.padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            // The mark is a silent icon: the selected semantics already say it, so it is not read aloud twice.
            if (selected) {
                // On the accent fill the check draws its outline only (D445).
                val check = AppIcons.outline(AppIcons.Check)
                Icon(check, contentDescription = null, tint = c.onAccent, modifier = Modifier.size(20.dp).drawsIcon("$tag-icon", check))
                Spacer(Modifier.width(6.dp))
            }
            // A leading icon (a role's, say) takes the label's colour; the label names the choice, so it is silent.
            if (icon != null) {
                Icon(icon, contentDescription = null, tint = if (selected) c.onAccent else c.text, modifier = Modifier.size(20.dp).drawsIcon("$tag-leading-icon", icon))
                Spacer(Modifier.width(6.dp))
            }
            Text(
                label,
                color = if (selected) c.onAccent else c.text,
                fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
            )
        }
    }
}
