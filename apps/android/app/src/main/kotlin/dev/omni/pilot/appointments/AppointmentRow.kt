package dev.omni.pilot.appointments

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.ui.pressable
import dev.omni.pilot.ui.theme.LocalOmniColors

/** One appointment in a list: a leading bar, the time range, the type, the other party, and words for the state. */
@Composable
fun AppointmentRow(appt: Appointment, viewer: ActingRole, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val c = LocalOmniColors.current
    val look = blockLook(appt)
    val shape = RoundedCornerShape(12.dp)
    val who = otherParty(appt, viewer)
    val tags = tagsOf(appt, look)
    val struck = if (look.cancelled) TextDecoration.LineThrough else null
    Row(
        modifier.fillMaxWidth().height(IntrinsicSize.Min).heightIn(min = 64.dp).clip(shape).background(look.fill)
            .border(1.dp, c.border, shape).pressable(onClick)
            .testTag("appt-row-${appt.id}").semantics(mergeDescendants = true) { appointmentBarColor = look.bar },
    ) {
        ColourBar(look)
        Column(Modifier.weight(1f).padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                JerusalemTime.formatRange(appt.starts_at, appt.ends_at),
                color = c.text, fontWeight = FontWeight.Bold, textDecoration = struck,
                style = MaterialTheme.typography.bodyMedium.merge(TextStyle(textDirection = TextDirection.Ltr)),
            )
            Text(typeName(appt), color = c.text, textDecoration = struck, modifier = Modifier.testTag("appt-title-${appt.id}"))
            if (who.isNotEmpty()) Text(who, color = c.muted, style = MaterialTheme.typography.bodyMedium)
            if (tags.isNotEmpty()) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    tags.forEach { TagPill(it) }
                }
            }
        }
    }
}
