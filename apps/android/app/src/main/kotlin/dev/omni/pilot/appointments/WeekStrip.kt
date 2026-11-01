package dev.omni.pilot.appointments

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.LocalDate

/**
 * Seven day cells, Sunday at the start edge (the row flips with RTL). A day in [none] says so to a screen reader and
 * cannot be pressed; the selected day is the accent fill under dark text and also says so. Tags: `week-strip`,
 * `strip-day-<date>`.
 */
@Composable
fun WeekStrip(
    days: List<LocalDate>,
    selected: LocalDate?,
    onSelect: (LocalDate) -> Unit,
    modifier: Modifier = Modifier,
    none: Set<LocalDate> = emptySet(),
) {
    val c = LocalOmniColors.current
    val today = JerusalemTime.today()
    Row(
        modifier.fillMaxWidth().testTag("week-strip").selectableGroup(),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        for (d in days) {
            val isSelected = d == selected
            val isNone = d in none
            val letter = str("appointments.weekdayLetter.${d.dayOfWeek.value % 7}")
            val label = "$letter ${d.dayOfMonth}" + if (isNone) ", " + str(K.APPOINTMENTS_NO_TIMES) else ""
            Surface(
                modifier = Modifier.weight(1f).heightIn(min = 64.dp).alpha(if (isNone) 0.5f else 1f)
                    .selectable(selected = isSelected, enabled = !isNone, role = Role.Button, onClick = { onSelect(d) })
                    .semantics(mergeDescendants = true) { contentDescription = label; if (isNone) disabled() }
                    .testTag("strip-day-$d"),
                shape = RoundedCornerShape(12.dp),
                color = if (isSelected) c.accent else c.surface,
                border = BorderStroke(1.dp, if (isSelected) c.text else c.border),
            ) {
                Column(Modifier.padding(vertical = 6.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                    Text(letter, color = if (isSelected) c.onAccent else c.muted, fontSize = 13.sp)
                    Text(
                        d.dayOfMonth.toString(),
                        color = if (isSelected) c.onAccent else c.text,
                        fontWeight = FontWeight.Bold,
                        style = TextStyle(textDirection = TextDirection.Ltr),
                    )
                    if (d == today) Text(str(K.APPOINTMENTS_TODAY), color = if (isSelected) c.onAccent else c.muted, fontSize = 11.sp)
                }
            }
        }
    }
}
