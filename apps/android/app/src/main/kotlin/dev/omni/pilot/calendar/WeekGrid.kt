package dev.omni.pilot.calendar

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.Tour
import dev.omni.pilot.appointments.AppointmentBlock
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.tours.TourBlock
import dev.omni.pilot.ui.glass.motionEnabled
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime

private val HOUR_COLUMN = 32.dp
private const val MIN_BLOCK = 32f

/**
 * Seven day columns, Sunday first, on the same 06:00-23:00 axis as the day view. A column's heading opens that day;
 * today's number sits on the accent. Overlapping blocks share their column's width. Appointments outside the span are
 * counted above and below the grid.
 *
 * With [onSpot] a tap on an empty spot of a day column calls it with the day and the tapped hour (D420); a spot whose hour
 * has already ended does nothing, and a tap on a block still opens that block. Each column then also offers a screen
 * reader the action [spotLabel], which calls [onSpot] with the day and no time (today and later days only). Without
 * [onSpot] the columns do not react. An hour is 72 dp by default, so a one-hour block has room for two lines (D421).
 */
@Composable
fun WeekGrid(
    week: List<LocalDate>,
    appts: List<Appointment>,
    pxPerHour: Float = 72f,
    onDay: (LocalDate) -> Unit,
    onAppointment: (String) -> Unit,
    modifier: Modifier = Modifier,
    viewer: ActingRole,
    tours: List<Tour> = emptyList(),
    onTour: (String) -> Unit = {},
    onSpot: ((LocalDate, LocalTime?) -> Unit)? = null,
    spotLabel: String? = null,
) {
    val c = LocalOmniColors.current
    val today = JerusalemTime.today()
    val columns = remember(week, appts, pxPerHour, tours) {
        week.map { d ->
            val layout = layoutDay(d, appts, emptyList(), START_HOUR, END_HOUR, pxPerHour, tours)
            Triple(d, lanesOf(layout.items, MIN_BLOCK), layout)
        }
    }
    val hiddenBefore = columns.sumOf { it.third.hiddenBefore }
    val hiddenAfter = columns.sumOf { it.third.hiddenAfter }
    val total = ((END_HOUR - START_HOUR) * pxPerHour).dp
    val scroll = rememberScrollState()
    val density = LocalDensity.current
    val animate = motionEnabled(LocalContext.current)
    val firstTop = columns.flatMap { it.second }.filter { it.item.kind != LayoutItem.Kind.Free }.minOfOrNull { it.item.top }
    val weekStart = week.firstOrNull()
    val spot = rememberUpdatedState(onSpot)

    LaunchedEffect(weekStart, firstTop != null) {
        val now = Instant.now().atZone(JerusalemTime.ZONE)
        val nowTop = if (week.contains(now.toLocalDate())) {
            (((now.hour * 60 + now.minute) - START_HOUR * 60) * pxPerHour / 60f).coerceIn(0f, (END_HOUR - START_HOUR) * pxPerHour)
        } else {
            null
        }
        val target = gridScrollTarget(nowTop, firstTop, pxPerHour) ?: return@LaunchedEffect
        val y = with(density) { target.dp.roundToPx() }
        if (animate) scroll.animateScrollTo(y) else scroll.scrollTo(y)
    }

    Column(modifier.testTag("week-grid")) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Spacer(Modifier.width(HOUR_COLUMN))
            for (d in week) {
                val isToday = d == today
                val label = dayLabel(d) + if (isToday) ", " + str(K.APPOINTMENTS_TODAY) else ""
                Column(
                    Modifier.weight(1f).heightIn(min = 56.dp).clickable(role = Role.Button) { onDay(d) }
                        .semantics { contentDescription = label }.testTag("week-col-$d"),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                ) {
                    Text(str("appointments.weekdayLetter.${d.dayOfWeek.value % 7}"), color = c.muted, fontSize = 13.sp)
                    Box(
                        Modifier.widthIn(min = 28.dp).height(28.dp).clip(CircleShape).background(if (isToday) c.accent else c.bg)
                            .testTag(if (isToday) "week-today" else "week-day-$d"),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            d.dayOfMonth.toString(),
                            color = if (isToday) c.onAccent else c.text,
                            fontWeight = FontWeight.Bold,
                            style = TextStyle(textDirection = TextDirection.Ltr),
                        )
                    }
                }
            }
        }
        if (hiddenBefore > 0) {
            Text(
                str(K.APPOINTMENTS_HIDDEN_BEFORE, "n" to hiddenBefore),
                color = c.muted, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.testTag("week-hidden-before"),
            )
        }
        Box(Modifier.weight(1f).fillMaxWidth().verticalScroll(scroll).testTag("week-scroll")) {
            Row(Modifier.fillMaxWidth().height(total + 14.dp).padding(vertical = 7.dp)) {
                Box(Modifier.width(HOUR_COLUMN).fillMaxHeight()) {
                    for (h in START_HOUR..END_HOUR) {
                        Text(
                            "%02d".format(h),
                            color = c.muted,
                            fontSize = 11.sp,
                            style = TextStyle(textDirection = TextDirection.Ltr, textAlign = TextAlign.Center),
                            modifier = Modifier.offset(y = ((h - START_HOUR) * pxPerHour).dp - 7.dp).width(HOUR_COLUMN - 4.dp),
                        )
                    }
                }
                for ((d, laned, _) in columns) {
                    BoxWithConstraints(
                        Modifier.weight(1f).fillMaxHeight().border(0.5.dp, c.border).testTag("week-body-$d")
                            .then(
                                if (onSpot == null) {
                                    Modifier
                                } else {
                                    Modifier
                                        .pointerInput(d, pxPerHour) {
                                            detectTapGestures { at ->
                                                val hour = (START_HOUR + (at.y / density.density / pxPerHour).toInt()).coerceIn(START_HOUR, END_HOUR - 1)
                                                val ends = d.atTime(hour, 0).plusHours(1).atZone(JerusalemTime.ZONE).toInstant()
                                                if (ends.isAfter(Instant.now())) spot.value?.invoke(d, LocalTime.of(hour, 0))
                                            }
                                        }
                                        .semantics {
                                            if (spotLabel != null && d >= today) {
                                                customActions = listOf(CustomAccessibilityAction(spotLabel) { spot.value?.invoke(d, null); true })
                                            }
                                        }
                                },
                            ),
                    ) {
                        for (h in START_HOUR..END_HOUR) {
                            Box(Modifier.offset(y = ((h - START_HOUR) * pxPerHour).dp).fillMaxWidth().height(0.5.dp).background(c.border))
                        }
                        for (placed in laned) {
                            val w = maxWidth / placed.lanes
                            val tour = placed.item.tour
                            if (tour != null) {
                                TourBlock(
                                    tour, onClick = { onTour(tour.id) },
                                    modifier = Modifier.offset(x = w * placed.lane, y = placed.item.top.dp).width(w).height(placed.item.height.dp),
                                )
                                continue
                            }
                            val appt = placed.item.appt ?: continue
                            AppointmentBlock(
                                appt, viewer, compact = true, onClick = { onAppointment(appt.id) },
                                modifier = Modifier.offset(x = w * placed.lane, y = placed.item.top.dp).width(w)
                                    .height(maxOf(placed.item.height, MIN_BLOCK).dp),
                            )
                        }
                    }
                }
            }
        }
        if (hiddenAfter > 0) {
            Text(
                str(K.APPOINTMENTS_HIDDEN_AFTER, "n" to hiddenAfter),
                color = c.muted, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.testTag("week-hidden-after"),
            )
        }
    }
}
