package dev.omni.pilot.branch

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.BranchInfoHoursDay
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.LocalDate

/** One weekday of the hours card. [windows] is `HH:MM–HH:MM` joined with `, `, empty when closed. */
data class HoursRow(val weekday: Int, val today: Boolean, val closed: Boolean, val special: Boolean, val windows: String)

/** The first seven of the server's days (Sunday to Saturday), with [today] the Jerusalem date. */
fun hoursWeek(days: List<BranchInfoHoursDay>, today: LocalDate): List<HoursRow> = days.take(7).map { d ->
    HoursRow(
        weekday = d.weekday,
        today = d.local_date == today.toString(),
        closed = d.closed || d.windows.isEmpty(),
        special = d.special,
        windows = if (d.closed) "" else d.windows.joinToString(", ") { "${it.local_start.take(5)}–${it.local_end.take(5)}" },
    )
}

/** The week as rows. Today, closed and special are words, never colour alone; the windows read left to right. Tags `hours-row-<weekday>`. */
@Composable
fun HoursWeek(rows: List<HoursRow>, modifier: Modifier = Modifier) {
    val c = LocalOmniColors.current
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        rows.forEach { row ->
            Row(Modifier.fillMaxWidth().testTag("hours-row-${row.weekday}"), horizontalArrangement = Arrangement.SpaceBetween) {
                Column(Modifier.padding(end = 12.dp)) {
                    Text(
                        str("hours.weekday.${row.weekday}"),
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = if (row.today) FontWeight.Bold else FontWeight.Normal,
                        color = c.text,
                    )
                    if (row.today) Text(str(K.HOURS_TODAY), style = MaterialTheme.typography.labelSmall, color = c.text, fontWeight = FontWeight.Bold)
                    if (row.special) Text(str(K.HOURS_SPECIAL), style = MaterialTheme.typography.labelSmall, color = c.muted)
                }
                Text(
                    if (row.closed) str(K.HOURS_CLOSED) else isolate(row.windows),
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (row.closed) c.muted else c.text,
                )
            }
        }
    }
}
