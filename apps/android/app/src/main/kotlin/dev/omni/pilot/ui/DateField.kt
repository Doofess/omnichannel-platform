package dev.omni.pilot.ui

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.dp
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.LocalDate

/** `d.M.yyyy`, no leading zeros (`1.12.2025`). Built from the numbers, so a device with another numeral set still shows 0-9. */
fun formatFieldDay(day: LocalDate): String = "${day.dayOfMonth}.${day.monthValue}.${day.year}"

/**
 * A read-only date field: the [label] above the day as `d.M.yyyy` (digits read left to right in both languages) and the calendar
 * icon, in the outline of a text field and at least 48 dp tall. The whole field is one button that calls [onClick] (it opens
 * [OmniDatePickerDialog]); a screen reader hears the label and the day. Put the test tag in [modifier].
 */
@Composable
fun DateField(label: String, value: LocalDate, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val c = LocalOmniColors.current
    val shape = MaterialTheme.shapes.extraSmall
    val day = formatFieldDay(value)
    Row(
        modifier.heightIn(min = 56.dp).clip(shape).border(1.dp, c.border, shape)
            .clickable(onClickLabel = label, role = Role.Button, onClick = onClick)
            // One element for the whole field: the label and the day are read together, and the icon is only decoration.
            .clearAndSetSemantics {
                role = Role.Button
                contentDescription = "$label, $day"
                text = AnnotatedString("$label $day")
            }
            .padding(horizontal = 12.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.bodySmall, color = c.muted, maxLines = 1)
            Text(isolate(day), style = MaterialTheme.typography.bodyLarge, color = c.text, maxLines = 1)
        }
        Icon(AppIcons.CalendarBlank, contentDescription = null, tint = c.text, modifier = Modifier.size(24.dp))
    }
}
