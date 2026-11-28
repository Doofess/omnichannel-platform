package dev.omni.pilot.calendar

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.omni.pilot.appointments.CalendarView
import dev.omni.pilot.shell.LocalOpenMenu
import dev.omni.pilot.shell.MenuButton
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.TodayCalendarIcon
import dev.omni.pilot.ui.rememberTodayDay
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.LocalDate

/** Whether [today] is outside the period [view] shows around [selected]; the list has no period. */
fun todayIsAway(view: CalendarView, selected: LocalDate, today: LocalDate): Boolean = when (view) {
    CalendarView.day -> today != selected
    CalendarView.week -> today !in JerusalemTime.weekOf(selected)
    CalendarView.month -> today.withDayOfMonth(1) != selected.withDayOfMonth(1)
    CalendarView.list -> false
}

/** "November", with its year ("November 2027") when that is not this year in Asia/Jerusalem. */
@Composable
private fun monthWithYear(d: LocalDate): String {
    val month = str("calendar.month.${d.monthValue}")
    return if (d.year == JerusalemTime.today().year) month else "$month ${isolate(d.year.toString())}"
}

/**
 * The title of a calendar (D423): the month of the period on show. A week across two months gives both joined by an en
 * dash, each with its year when that is not this year; the List view shows the selected day's month.
 */
@Composable
fun calendarTitle(view: CalendarView, selected: LocalDate): String {
    if (view == CalendarView.week) {
        val week = JerusalemTime.weekOf(selected)
        if (week.first().monthValue != week.last().monthValue) return monthWithYear(week.first()) + "–" + monthWithYear(week.last())
    }
    return monthWithYear(selected)
}

/**
 * The top row of the staff calendar and a member's appointments (D423, with the swipes of D422): the Appointments icon
 * (D437, decoration, tag `title-icon`; left out when the title would otherwise not fit its two lines) and the month on show as a
 * big bold title on the leading side (a heading for a screen reader, tag `calendar-title`), then, 8 dp apart at the other
 * end, the round 48 dp Today button when [onToday] is given (a button: the soft tone with `onAccentSoft` content, as the arrows, D418 and D533; a calendar mark
 * holding today's day of the month; tag `calendar-today`) and the round neutral view-menu button (a mark of six dots in a
 * rounded square; tag `calendar-view-menu`) that opens Day, Week, Month and List. The menu items keep the tags
 * `calendar-view-<view>` and mark the view on show with a check mark and `selected` semantics.
 */
@Composable
fun CalendarTopBar(
    view: CalendarView,
    selected: LocalDate,
    onView: (CalendarView) -> Unit,
    onToday: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    val c = LocalOmniColors.current
    var open by remember { mutableStateOf(false) }
    val todayWord = str(K.APPOINTMENTS_TODAY)
    val menuWord = str(K.CALENDAR_VIEW_LABEL)
    val title = calendarTitle(view, selected)
    val titleStyle = MaterialTheme.typography.headlineMedium.copy(fontWeight = FontWeight.Bold)
    val measurer = rememberTextMeasurer()
    val iconRoom = with(LocalDensity.current) { (28.dp + 8.dp).roundToPx() }
    // The side menu's button leads the row on a tab's root screen (S35); a calendar opened anywhere else has none.
    val openMenu = LocalOpenMenu.current
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        if (openMenu != null) MenuButton(openMenu)
        // The icon gives way to a title that needs its room (a week across two months on a narrow phone). The title is
        // measured in the room the icon would leave it before anything is drawn, so the icon never shows beside a title
        // it would cut, and the answer follows the width, the text and the font size with nothing remembered.
        BoxWithConstraints(Modifier.weight(1f)) {
            val left = constraints.maxWidth - iconRoom
            val withIcon = left > 0 &&
                !measurer.measure(title, titleStyle, TextOverflow.Ellipsis, maxLines = 2, constraints = Constraints(maxWidth = left)).hasVisualOverflow
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (withIcon) {
                    TodayCalendarIcon(rememberTodayDay(), Modifier.testTag("title-icon"), tint = c.text, size = 28.dp)
                }
                Text(
                    title,
                    color = c.text,
                    style = titleStyle,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f).semantics { heading() }.testTag("calendar-title"),
                )
            }
        }
        if (onToday != null) {
            Surface(
                onClick = onToday,
                modifier = Modifier.size(48.dp).semantics { contentDescription = todayWord }.testTag("calendar-today"),
                shape = CircleShape,
                color = c.accentSoft,
                contentColor = c.onAccentSoft,
            ) {
                Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) { TodayMark(c.onAccentSoft) }
            }
        }
        Box {
            Surface(
                onClick = { open = true },
                modifier = Modifier.size(48.dp).semantics { contentDescription = menuWord }.testTag("calendar-view-menu"),
                shape = CircleShape,
                color = c.surface,
                contentColor = c.text,
                border = BorderStroke(0.5.dp, c.border),
            ) {
                Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) { ViewMark(c.text) }
            }
            DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = c.bg, border = BorderStroke(0.5.dp, c.border)) {
                for ((v, word) in listOf(
                    CalendarView.day to str(K.CALENDAR_VIEW_DAY),
                    CalendarView.week to str(K.CALENDAR_VIEW_WEEK),
                    CalendarView.month to str(K.CALENDAR_VIEW_MONTH),
                    CalendarView.list to str(K.CALENDAR_VIEW_LIST),
                )) {
                    val on = v == view
                    DropdownMenuItem(
                        text = { Text(word, color = c.text, fontWeight = if (on) FontWeight.Bold else FontWeight.Normal) },
                        onClick = { open = false; onView(v) },
                        trailingIcon = if (on) ({ Icon(AppIcons.Check, contentDescription = null, tint = c.text) }) else null,
                        modifier = Modifier.semantics { this.selected = on }.testTag("calendar-view-${v.name}"),
                    )
                }
            }
        }
    }
}

/** A calendar page of 26 dp in [color] with today's day of the month in it. */
@Composable
private fun TodayMark(color: Color) {
    Box(Modifier.size(26.dp), contentAlignment = Alignment.BottomCenter) {
        Canvas(Modifier.size(26.dp)) {
            val stroke = 2.dp.toPx()
            val top = 3.dp.toPx()
            drawRoundRect(color, Offset(stroke / 2, top), Size(size.width - stroke, size.height - top - stroke / 2), CornerRadius(5.dp.toPx()), style = Stroke(stroke))
            drawLine(color, Offset(stroke / 2, top + 7.dp.toPx()), Offset(size.width - stroke / 2, top + 7.dp.toPx()), stroke)
            for (x in listOf(8.dp, 18.dp)) drawLine(color, Offset(x.toPx(), 0f), Offset(x.toPx(), 6.dp.toPx()), stroke, cap = androidx.compose.ui.graphics.StrokeCap.Round)
        }
        Text(
            JerusalemTime.today().dayOfMonth.toString(),
            color = color, fontSize = 11.sp, lineHeight = 11.sp, fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(bottom = 3.dp),
        )
    }
}

/** Six dots (two columns of three) in a rounded square, the mark of the view menu. */
@Composable
private fun ViewMark(color: Color) {
    Canvas(Modifier.size(24.dp)) {
        val stroke = 1.5.dp.toPx()
        drawRoundRect(color, Offset(stroke / 2, stroke / 2), Size(size.width - stroke, size.height - stroke), CornerRadius(6.dp.toPx()), style = Stroke(stroke))
        for (col in 0..1) for (row in 0..2) {
            drawCircle(color, 1.8.dp.toPx(), Offset(size.width * (0.35f + 0.3f * col), size.height * (0.25f + 0.25f * row)))
        }
    }
}
