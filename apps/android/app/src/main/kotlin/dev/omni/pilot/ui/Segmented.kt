package dev.omni.pilot.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.omni.pilot.ui.theme.LocalOmniColors

/** A row of exclusive choices (value to label). The group has [testTag]; each option has `testTag-value`. */
@Composable
fun Segmented(
    options: List<Pair<String, String>>,
    selected: String,
    onSelect: (String) -> Unit,
    testTag: String,
    modifier: Modifier = Modifier,
    /** Values that are shown muted and cannot be chosen. */
    disabled: Set<String> = emptySet(),
) {
    val c = LocalOmniColors.current
    val shape = RoundedCornerShape(12.dp)
    Row(
        modifier.fillMaxWidth().testTag(testTag).clip(shape).border(1.dp, c.border, shape).background(c.surface).selectableGroup(),
    ) {
        for ((value, label) in options) {
            Option(label, value == selected, value !in disabled, Modifier.weight(1f).testTag("$testTag-$value")) { onSelect(value) }
        }
    }
}

@Composable
private fun RowScope.Option(label: String, on: Boolean, enabled: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val c = LocalOmniColors.current
    Box(
        modifier.heightIn(min = 48.dp).background(if (on) c.accent else c.surface)
            .alpha(if (enabled) 1f else 0.6f)
            .selectable(selected = on, enabled = enabled, role = Role.RadioButton, onClick = onClick)
            .semantics { if (!enabled) disabled() }.padding(horizontal = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, color = if (!enabled) c.muted else if (on) c.onAccent else c.text, style = MaterialTheme.typography.labelLarge)
    }
}
