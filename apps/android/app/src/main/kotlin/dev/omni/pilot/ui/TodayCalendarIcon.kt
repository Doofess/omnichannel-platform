package dev.omni.pilot.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleResumeEffect
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.ui.glass.TitleIconName
import java.time.Instant
import kotlinx.coroutines.delay

/** Where the day number sits on the icon's 256 grid, and how big it is: the same numbers as the Windows app (`TodayCalendarIcon.tsx`). */
const val TODAY_ICON_CENTRE_X = 128
const val TODAY_ICON_CENTRE_Y = 152
const val TODAY_ICON_FONT = 96

private const val GRID = 256f

/** The day shown on the icon, read by tests; nothing speaks it. */
internal val TodayIconDay = SemanticsPropertyKey<Int>("TodayIconDay")

/** The clock the calendar icon reads. Tests provide a fixed one. */
val LocalNow = staticCompositionLocalOf<() -> Instant> { Instant::now }

/** The day of the month in Asia/Jerusalem, 1 to 31, never the device's zone. */
fun dayOfMonthInIsrael(now: Instant): Int = now.atZone(JerusalemTime.ZONE).dayOfMonth

/** Today's day of the month in Israel, read again at the next midnight there and when the app comes back to the front, as the Home greeting is. */
@Composable
fun rememberTodayDay(): Int {
    val now = LocalNow.current
    var day by remember(now) { mutableIntStateOf(dayOfMonthInIsrael(now())) }
    LaunchedEffect(now) {
        while (true) {
            val at = now()
            val midnight = at.atZone(JerusalemTime.ZONE).toLocalDate().plusDays(1).atStartOfDay(JerusalemTime.ZONE).toInstant()
            delay((midnight.toEpochMilli() - at.toEpochMilli()).coerceAtLeast(1L))
            day = dayOfMonthInIsrael(now())
        }
    }
    LifecycleResumeEffect(now) {
        day = dayOfMonthInIsrael(now())
        onPauseOrDispose {}
    }
    return day
}

/**
 * The calendar page with [day] on it (D445): `AppIcons.CalendarBlank` and the number, centred on the middle of the page
 * under the header band, bold, in [tint]. The number scales with the icon and not with the user's font size, so it is
 * measured at a font scale of 1 from the icon's size in pixels. The number is decoration: it adds no spoken text.
 */
@Composable
fun TodayCalendarIcon(day: Int, modifier: Modifier = Modifier, tint: Color = LocalContentColor.current, size: Dp = 24.dp) {
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val style = LocalTextStyle.current
    // Measured once per day, icon size, density and text style, without the colour (which the bottom bar animates); the Canvas draws it in [tint].
    val sizePx = with(density) { size.toPx() }
    val scale = sizePx / GRID
    val layout = remember(day, sizePx, density.density, style) {
        val steady = Density(density.density, fontScale = 1f)
        measurer.measure(
            day.toString(),
            style.copy(
                fontSize = (TODAY_ICON_FONT * scale / steady.density).sp,
                fontWeight = FontWeight.Bold,
                lineHeight = TextUnit.Unspecified,
                letterSpacing = TextUnit.Unspecified,
            ),
            density = steady,
        )
    }
    Box(modifier.size(size).semantics { this[TitleIconName] = AppIcons.CalendarBlank.name; this[TodayIconDay] = day }) {
        Icon(AppIcons.CalendarBlank, contentDescription = null, tint = tint, modifier = Modifier.fillMaxSize())
        Canvas(Modifier.fillMaxSize()) {
            drawText(
                layout,
                color = tint,
                topLeft = Offset(
                    TODAY_ICON_CENTRE_X * scale - layout.size.width / 2f,
                    TODAY_ICON_CENTRE_Y * scale - layout.size.height / 2f,
                ),
            )
        }
    }
}
