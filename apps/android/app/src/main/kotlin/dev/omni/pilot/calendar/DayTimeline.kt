package dev.omni.pilot.calendar

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.FreeWindow
import dev.omni.pilot.api.model.FreeWindowState
import dev.omni.pilot.api.model.Tour
import dev.omni.pilot.appointments.AppointmentBlock
import dev.omni.pilot.appointments.dashedBorder
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.tours.TourBlock
import dev.omni.pilot.ui.glass.motionEnabled
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.Instant
import java.time.LocalDate

/** The widest regular branch hours (D150), the same for every day. */
const val START_HOUR = 6
const val END_HOUR = 23

private const val MIN_BLOCK = 28f
private val LABEL_WIDTH = 48.dp
private val LABEL_PAD = 10.dp

/** The pixel (dp) offset of the current time on [day]'s timeline, or null when [day] is not today. */
private fun currentTop(day: LocalDate, pxPerHour: Float): Float? {
    val now = Instant.now().atZone(JerusalemTime.ZONE)
    if (now.toLocalDate() != day) return null
    val minutes = now.hour * 60 + now.minute
    return ((minutes - START_HOUR * 60) * pxPerHour / 60f).coerceIn(0f, (END_HOUR - START_HOUR) * pxPerHour)
}

/**
 * One day on a vertical time axis, 06:00 to 23:00: appointment blocks and free time (a dashed outline with a "+"),
 * overlapping ones side by side. A block under 28 dp is drawn at 28 dp. Appointments wholly outside the span are
 * counted in a line above or below. It scrolls once per day by [gridScrollTarget].
 * Without [onFree] free time is shown as a label only.
 */
@Composable
fun DayTimeline(
    day: LocalDate,
    appts: List<Appointment>,
    free: List<FreeWindow>,
    pxPerHour: Float = GRID_HOUR_DP,
    onAppointment: (String) -> Unit,
    onFree: ((FreeWindow) -> Unit)?,
    modifier: Modifier = Modifier,
    viewer: ActingRole,
    tours: List<Tour> = emptyList(),
    onTour: (String) -> Unit = {},
) {
    val c = LocalOmniColors.current
    val layout = remember(day, appts, free, pxPerHour, tours) { layoutDay(day, appts, free, START_HOUR, END_HOUR, pxPerHour, tours) }
    val laned = remember(layout) { lanesOf(layout.items, MIN_BLOCK) }
    val total = ((END_HOUR - START_HOUR) * pxPerHour).dp
    val scroll = rememberScrollState()
    val density = LocalDensity.current
    val animate = motionEnabled(LocalContext.current)
    val firstTop = layout.items.filter { it.kind != LayoutItem.Kind.Free }.minOfOrNull { it.top }

    LaunchedEffect(day, firstTop != null) {
        val target = gridScrollTarget(currentTop(day, pxPerHour), firstTop, pxPerHour) ?: return@LaunchedEffect
        val y = with(density) { target.dp.roundToPx() }
        if (animate) scroll.animateScrollTo(y) else scroll.scrollTo(y)
    }

    Column(modifier) {
        if (layout.hiddenBefore > 0) {
            Text(
                str(K.APPOINTMENTS_HIDDEN_BEFORE, "n" to layout.hiddenBefore),
                color = c.muted, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = 16.dp).testTag("hidden-before"),
            )
        }
        Box(Modifier.weight(1f).fillMaxWidth().verticalScroll(scroll).testTag("day-timeline")) {
            Box(Modifier.fillMaxWidth().padding(vertical = LABEL_PAD).height(total)) {
                for (h in START_HOUR..END_HOUR) {
                    val top = ((h - START_HOUR) * pxPerHour).dp
                    Box(Modifier.offset(x = LABEL_WIDTH, y = top).fillMaxWidth().height(1.dp).background(c.border))
                    Text(
                        "%02d:00".format(h),
                        color = c.muted,
                        style = TextStyle(textDirection = TextDirection.Ltr, textAlign = TextAlign.Center),
                        fontSize = 12.sp,
                        // 4 dp from the screen edge, now that the grid runs to it (D533).
                        modifier = Modifier.offset(y = top - 9.dp).padding(start = 4.dp).width(LABEL_WIDTH - 4.dp),
                    )
                }
                BoxWithConstraints(Modifier.padding(start = LABEL_WIDTH).fillMaxSize().testTag("day-track")) {
                    for (placed in laned) {
                        val item = placed.item
                        val w = maxWidth / placed.lanes
                        // A tour is drawn at its true height (ten minutes is a short block); everything else has a floor.
                        val h = (if (item.kind == LayoutItem.Kind.Tour) item.height else maxOf(item.height, MIN_BLOCK)).dp
                        val place = Modifier.offset(x = w * placed.lane, y = item.top.dp).width(w).height(h).padding(end = 2.dp)
                        if (item.kind == LayoutItem.Kind.Tour) {
                            val tour = item.tour ?: continue
                            TourBlock(tour, onClick = { onTour(tour.id) }, modifier = place)
                        } else if (item.kind == LayoutItem.Kind.Appt) {
                            val appt = item.appt ?: continue
                            AppointmentBlock(appt, viewer, compact = h < 44.dp, onClick = { onAppointment(appt.id) }, modifier = place)
                        } else {
                            val window = item.id.substringAfterLast(':').toIntOrNull()?.let { free.getOrNull(it) }
                            FreeBlock(item, window, onFree, place)
                        }
                    }
                }
            }
        }
        if (layout.hiddenAfter > 0) {
            Text(
                str(K.APPOINTMENTS_HIDDEN_AFTER, "n" to layout.hiddenAfter),
                color = c.muted, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = 16.dp).testTag("hidden-after"),
            )
        }
    }
}

@Composable
private fun FreeBlock(item: LayoutItem, window: FreeWindow?, onFree: ((FreeWindow) -> Unit)?, modifier: Modifier) {
    val c = LocalOmniColors.current
    val label = str(if (item.state == FreeWindowState.DRAFT.value) K.APPOINTMENTS_FREE_DRAFT else K.APPOINTMENTS_FREE)
    val range = JerusalemTime.formatRange(item.startsAt, item.endsAt)
    val tappable = onFree != null && window != null
    val tap = if (tappable) Modifier.clickable(role = Role.Button) { onFree?.invoke(window!!) } else Modifier
    Row(
        modifier.testTag("free-${item.id}").dashedBorder(c.border).then(tap)
            .semantics(mergeDescendants = true) { contentDescription = "$label, $range" }
            .padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, color = c.muted, style = MaterialTheme.typography.bodyMedium, maxLines = 1, modifier = Modifier.weight(1f))
        if (tappable) Text("+", color = c.muted, style = MaterialTheme.typography.titleMedium)
    }
}
