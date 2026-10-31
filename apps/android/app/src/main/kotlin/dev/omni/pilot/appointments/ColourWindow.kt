package dev.omni.pilot.appointments

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.Key
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors
import dev.omni.pilot.ui.theme.Palette
import dev.omni.pilot.ui.theme.Tokens

/** The swatch of [key] for the current light or dark theme. */
@Composable
internal fun swatchOf(key: Key): Color = Palette.swatch(key.value, dark = LocalOmniColors.current.bg == Tokens.dark.bg)

/**
 * The private colour window (port of `ColourSheet.tsx`, as a centred pop-up). [selected] is the viewer's own pick, null
 * for the default; [inherited] is what the default gives, when known. Picking a row calls [onPick] with its key (null
 * for the default); closing is the caller's. Tags: `colour-dialog`, `colour-choices`, `colour-default`,
 * `colour-default-dot`, `colour-<key>`.
 */
@Composable
fun ColourWindow(title: String, selected: Key?, inherited: Key?, onPick: (Key?) -> Unit, onDismiss: () -> Unit) {
    OmniDialog(title = title, onDismiss = onDismiss, testTag = "colour-dialog") {
        Column(Modifier.fillMaxWidth().selectableGroup().testTag("colour-choices"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            val label = if (inherited != null) str(K.COLOUR_DEFAULT_NAMED, "name" to str(colourNameKey(inherited))) else str(K.COLOUR_DEFAULT)
            ColourRow(label, selected == null, "colour-default", inherited, "colour-default-dot") { onPick(null) }
            for (key in COLOUR_CHOICES) {
                ColourRow(str(colourNameKey(key)), selected == key, "colour-${key.value}", key, null) { onPick(key) }
            }
        }
    }
}

/** One radio row, at least 48 dp tall; the chosen one is bold and carries a check mark. */
@Composable
private fun ColourRow(label: String, checked: Boolean, tag: String, dot: Key?, dotTag: String?, onClick: () -> Unit) {
    val c = LocalOmniColors.current
    Row(
        Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp)
            .selectable(selected = checked, role = Role.RadioButton, onClick = onClick)
            .padding(horizontal = 4.dp).testTag(tag),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (dot != null) ColourDot(dot, dotTag)
        Text(label, color = c.text, fontWeight = if (checked) FontWeight.Bold else FontWeight.Normal, modifier = Modifier.weight(1f))
        // A silent icon: the selected state is already announced by the row.
        if (checked) Icon(Icons.Filled.Check, contentDescription = null, tint = c.text, modifier = Modifier.size(20.dp))
    }
}

/** A round swatch; it carries no text, the name beside it does. */
@Composable
internal fun ColourDot(key: Key, tag: String? = null) {
    val base = Modifier.size(24.dp).background(swatchOf(key), CircleShape)
    Box(if (tag != null) base.testTag(tag) else base)
}
