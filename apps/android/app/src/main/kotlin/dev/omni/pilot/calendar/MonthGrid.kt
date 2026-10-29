package dev.omni.pilot.calendar

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.LocalDate

/** "Sunday, 25 October" in the reader's language, for a spoken label. */
@Composable
internal fun dayLabel(d: LocalDate): String = str(
    K.CALENDAR_DAY_HEADING,
    "weekday" to str("hours.weekday.${d.dayOfWeek.value % 7}"),
    "day" to d.dayOfMonth,
    "month" to str("calendar.month.${d.monthValue}"),
)

/**
 * A month as weeks of seven day cells, Sunday first. A day with appointments shows a dot and says its count; the days of
 * the neighbouring months fill the ends, muted and not tappable. [selected] is filled with the accent, today is outlined.
 */
@Composable
fun MonthGrid(year: Int, month: Int, counts: Map<LocalDate, Int>, selected: LocalDate, onDay: (LocalDate) -> Unit, modifier: Modifier = Modifier) {
    val c = LocalOmniColors.current
    val today = JerusalemTime.today()
    val weeks = remember(year, month) { weeksOfMonth(year, month) }
    Column(modifier.fillMaxWidth().testTag("month-grid"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(Modifier.fillMaxWidth()) {
            for (i in 0..6) {
                Box(Modifier.weight(1f).heightIn(min = 24.dp), contentAlignment = Alignment.Center) {
                    Text(str("appointments.weekdayLetter.$i"), color = c.muted, fontSize = 13.sp)
                }
            }
        }
        weeks.forEachIndexed { w, week ->
            Row(Modifier.fillMaxWidth().testTag("month-week-$w"), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                for (d in week) {
                    val inMonth = d.year == year && d.monthValue == month
                    val count = if (inMonth) counts[d] ?: 0 else 0
                    val isSelected = d == selected && inMonth
                    val isToday = d == today
                    val countText = when (count) {
                        0 -> str(K.CALENDAR_EMPTY_DAY)
                        1 -> str(K.CALENDAR_COUNT_ONE)
                        else -> str(K.CALENDAR_COUNT, "n" to count)
                    }
                    val label = if (inMonth) "${dayLabel(d)}, $countText" else dayLabel(d)
                    val shape = RoundedCornerShape(12.dp)
                    Column(
                        Modifier.weight(1f).heightIn(min = 52.dp).clip(shape)
                            .background(if (isSelected) c.accent else c.bg)
                            .border(if (isToday) 2.dp else 0.5.dp, if (isToday) c.text else c.border, shape)
                            .let { if (inMonth) it.clickable(role = Role.Button) { onDay(d) } else it.alpha(0.4f).semantics { disabled() } }
                            .semantics { contentDescription = label }
                            .testTag("month-day-$d")
                            .padding(vertical = 4.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center,
                    ) {
                        Text(
                            d.dayOfMonth.toString(),
                            color = if (isSelected) c.onAccent else if (inMonth) c.text else c.muted,
                            fontWeight = if (isToday) FontWeight.Bold else FontWeight.Normal,
                            style = TextStyle(textDirection = TextDirection.Ltr),
                        )
                        if (count > 0) {
                            Box(Modifier.padding(top = 2.dp).size(6.dp).clip(CircleShape).background(if (isSelected) c.onAccent else c.text).testTag("month-dot-$d"))
                        }
                    }
                }
            }
        }
    }
}
