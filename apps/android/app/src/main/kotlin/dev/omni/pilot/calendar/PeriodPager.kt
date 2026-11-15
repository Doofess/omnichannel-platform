package dev.omni.pilot.calendar

import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.VerticalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import kotlinx.coroutines.flow.distinctUntilChanged

private const val PAGES = 20_000
private const val MID = PAGES / 2

/** The first day of the period holding [day]: the day itself, its week's Sunday, or the 1st of its month (D422). */
fun periodStart(day: LocalDate, unit: ChronoUnit): LocalDate = when (unit) {
    ChronoUnit.WEEKS -> JerusalemTime.weekOf(day).first()
    ChronoUnit.MONTHS -> day.withDayOfMonth(1)
    else -> day
}

/**
 * The day a swipe into another period lands on, as the arrows did (D422): a day moves to [start]; a week keeps the
 * selected day's Sunday-first weekday; a month keeps the day of the month, the last day when that month is shorter.
 */
fun carryInto(selected: LocalDate, start: LocalDate, unit: ChronoUnit): LocalDate = when (unit) {
    ChronoUnit.WEEKS -> start.plusDays((selected.dayOfWeek.value % 7).toLong())
    ChronoUnit.MONTHS -> start.withDayOfMonth(minOf(selected.dayOfMonth, start.lengthOfMonth()))
    else -> start
}

/**
 * A swipe moves the period (D422). [period] is the first day of the period on show (the day, the week's Sunday, the
 * month's 1st) and [unit] is `DAYS`, `WEEKS` or `MONTHS`. A [HorizontalPager] follows the reading direction (in
 * right-to-left the next page is on the left) and a [VerticalPager] puts the next below. There are 20 000 pages with the
 * first composition's period in the middle; page p draws `content(origin + (p - middle) units)` in a box tagged
 * `<testTag>-page-<date>`.
 *
 * When the pager settles on a period other than [period] it calls [onShow] with that absolute period (so two quick swipes
 * end two periods on, not three). When [period] changes from outside (Today, the strip, the view menu) the pager jumps to
 * it without a slide, unless it is already there or a finger is dragging. The pager carries two custom accessibility
 * actions, [prevLabel] and [nextLabel], that call [onShow] with the period before and after.
 */
@Composable
fun PeriodPager(
    period: LocalDate,
    unit: ChronoUnit,
    vertical: Boolean,
    prevLabel: String,
    nextLabel: String,
    onShow: (LocalDate) -> Unit,
    testTag: String,
    modifier: Modifier = Modifier,
    content: @Composable (LocalDate) -> Unit,
) {
    val origin = remember { period }
    val state = rememberPagerState(initialPage = MID) { PAGES }
    val latestPeriod by rememberUpdatedState(period)
    val latestOnShow by rememberUpdatedState(onShow)
    val dragged by state.interactionSource.collectIsDraggedAsState()
    // The screen may answer a swipe late (its calendar works one request at a time), so [period] can trail the pager.
    // `sync[0]` is the last period reported through onShow that [period] has not reached yet; `sync[1]` the period the
    // effect below last saw. Plain holders: neither is drawn.
    val sync = remember { arrayOfNulls<LocalDate>(2) }

    LaunchedEffect(state) {
        snapshotFlow { state.settledPage }.distinctUntilChanged().collect { page ->
            val shown = origin.plus((page - MID).toLong(), unit)
            // Compared with the last report still on its way, so a swipe there and back reports the way back too.
            if (shown != (sync[0] ?: latestPeriod)) {
                sync[0] = shown
                latestOnShow(shown)
            }
        }
    }
    LaunchedEffect(period) {
        val pending = sync[0]
        val before = sync[1]
        sync[1] = period
        if (pending != null) {
            if (period == pending) {
                sync[0] = null
                return@LaunchedEffect
            }
            // An earlier swipe's late answer while the newest is still on its way: the pager already shows the newest.
            // A report equal to the period seen before is stale (its answers came in one frame), and no longer holds.
            if (pending != before) return@LaunchedEffect
            sync[0] = null
        }
        val target = (MID + unit.between(origin, period).toInt()).coerceIn(0, PAGES - 1)
        if (target != state.currentPage && !dragged) state.scrollToPage(target)
    }

    val semanticsModifier = modifier.testTag(testTag).semantics {
        customActions = listOf(
            CustomAccessibilityAction(prevLabel) { latestOnShow(latestPeriod.minus(1, unit)); true },
            CustomAccessibilityAction(nextLabel) { latestOnShow(latestPeriod.plus(1, unit)); true },
        )
    }
    val page: @Composable (Int) -> Unit = { p ->
        val day = origin.plus((p - MID).toLong(), unit)
        // No size of its own: a page fills what the pager gives it only when its content asks to (a pager of fixed height), and wraps otherwise (the week strip).
        Box(Modifier.testTag("$testTag-page-$day")) { content(day) }
    }
    if (vertical) {
        VerticalPager(state, semanticsModifier, key = { it }, pageContent = { page(it) })
    } else {
        HorizontalPager(state, semanticsModifier, key = { it }, pageContent = { page(it) })
    }
}
