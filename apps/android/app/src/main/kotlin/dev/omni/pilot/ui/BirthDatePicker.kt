package dev.omni.pilot.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.LocalDate
import java.time.YearMonth
import kotlin.math.abs
import kotlinx.coroutines.launch

/** The first year the birth date picker offers. */
const val BIRTH_MIN_YEAR = 1900

/** Where the picker opens when the field holds no usable date. */
val BIRTH_PICKER_START: LocalDate = LocalDate.of(2000, 1, 1)

/**
 * The date the picker opens on: the field's own when it is a real date from 1 January of [minYear] to [today] (the last day offered;
 * for a start date, one year after today), else [fallback] (the birth date: [BIRTH_PICKER_START]; the start date: today).
 */
fun pickerStart(fieldValue: String, today: LocalDate, minYear: Int = BIRTH_MIN_YEAR, fallback: LocalDate = BIRTH_PICKER_START): LocalDate {
    val iso = birthDateToIso(fieldValue) ?: return fallback
    val date = LocalDate.parse(iso)
    return if (date < LocalDate.of(minYear, 1, 1) || date > today) fallback else date
}

/** The months the wheel offers in [year]: all twelve, or up to [today]'s month in the current year. */
fun pickerMonths(year: Int, today: LocalDate): IntRange = 1..(if (year >= today.year) today.monthValue else 12)

/** The days the wheel offers in [year] and [month]: the whole month, or up to [today] in the current month. */
fun pickerDays(year: Int, month: Int, today: LocalDate): IntRange {
    val length = YearMonth.of(year, month).lengthOfMonth()
    return 1..(if (year == today.year && month == today.monthValue) minOf(length, today.dayOfMonth) else length)
}

/**
 * The nearest date the wheels offer for the three numbers: a year outside 1900 to [today]'s year moves to the nearest, a month out of
 * range to the last one offered, then a day out of range to the last one offered (29 February 2024 with the year moved to 2023 is 28 February).
 */
fun pickerMove(year: Int, month: Int, day: Int, today: LocalDate, minYear: Int = BIRTH_MIN_YEAR): LocalDate {
    val y = year.coerceIn(minYear, today.year)
    val m = month.coerceIn(1, pickerMonths(y, today).last)
    val d = day.coerceIn(1, pickerDays(y, m, today).last)
    return LocalDate.of(y, m, d)
}

private const val VISIBLE_ROWS = 5
private val ROW_HEIGHT = 44.dp

/**
 * The birth date window: three snapping wheels (day, month, year in the screen's direction) between two hairlines, over [start]. Choose
 * answers with the date the wheels show (a wheel reports its row only once it stops, so Choose waits for any moving wheel), Cancel and
 * Back close the window only.
 */
@Composable
fun BirthDatePickerDialog(
    start: LocalDate,
    today: LocalDate,
    onChoose: (LocalDate) -> Unit,
    onDismiss: () -> Unit,
    minYear: Int = BIRTH_MIN_YEAR,
    title: String = str(K.DETAILS_BIRTH_DATE),
) {
    val c = LocalOmniColors.current
    var year by remember { mutableIntStateOf(start.year) }
    var month by remember { mutableIntStateOf(start.monthValue) }
    var day by remember { mutableIntStateOf(start.dayOfMonth) }
    val fontScale = LocalDensity.current.fontScale.coerceIn(1f, 1.6f)
    val rowHeight = ROW_HEIGHT * fontScale
    fun move(y: Int, m: Int, d: Int) {
        val moved = pickerMove(y, m, d, today, minYear)
        year = moved.year
        month = moved.monthValue
        day = moved.dayOfMonth
    }
    var dayMoving by remember { mutableStateOf(false) }
    var monthMoving by remember { mutableStateOf(false) }
    var yearMoving by remember { mutableStateOf(false) }
    var choosing by remember { mutableStateOf(false) }
    // Choose answers once every wheel has stopped and reported its row.
    LaunchedEffect(choosing, dayMoving, monthMoving, yearMoving) {
        if (choosing && !dayMoving && !monthMoving && !yearMoving) onChoose(LocalDate.of(year, month, day))
    }
    OmniDialog(title = title, onDismiss = onDismiss, testTag = "birth-picker") {
        // The two hairlines run across all three wheels, around the centred row.
        Row(
            Modifier.fillMaxWidth().padding(vertical = 8.dp).drawBehind {
                val top = rowHeight.toPx() * (VISIBLE_ROWS / 2)
                val bottom = top + rowHeight.toPx()
                drawLine(c.border, Offset(0f, top), Offset(size.width, top), strokeWidth = 1.dp.toPx())
                drawLine(c.border, Offset(0f, bottom), Offset(size.width, bottom), strokeWidth = 1.dp.toPx())
            },
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            val days = pickerDays(year, month, today)
            Wheel(
                tag = "birth-wheel-day", count = days.last, selected = day - 1, rowHeight = rowHeight,
                onSelect = { move(year, month, it + 1) }, onMoving = { dayMoving = it }, label = { isolate((it + 1).toString()) }, modifier = Modifier.weight(1f),
            )
            Wheel(
                tag = "birth-wheel-month", count = pickerMonths(year, today).last, selected = month - 1, rowHeight = rowHeight,
                onSelect = { move(year, it + 1, day) }, onMoving = { monthMoving = it }, label = { str("calendar.month.${it + 1}") }, modifier = Modifier.weight(1.6f),
            )
            Wheel(
                tag = "birth-wheel-year", count = today.year - minYear + 1, selected = year - minYear, rowHeight = rowHeight,
                onSelect = { move(it + minYear, month, day) }, onMoving = { yearMoving = it }, label = { isolate((it + minYear).toString()) }, modifier = Modifier.weight(1.2f),
            )
        }
        Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OmniButton(str(K.COMMON_CANCEL), onClick = onDismiss, variant = ButtonVariant.Quiet, modifier = Modifier.weight(1f).testTag("birth-picker-cancel"))
            OmniButton(
                str(K.COMMON_CHOOSE), onClick = { choosing = true },
                modifier = Modifier.weight(1f).testTag("birth-picker-choose"),
            )
        }
    }
}

/** How far the item at [index] sits from the middle of the wheel, in pixels; null while that item is not laid out. */
private fun LazyListState.centreDelta(index: Int): Int? {
    val info = layoutInfo
    val item = info.visibleItemsInfo.firstOrNull { it.index == index } ?: return null
    return item.offset + item.size / 2 - (info.viewportSize.height / 2 - info.beforeContentPadding)
}

/**
 * One wheel of [count] rows (the row at [selected] is where it opens). It snaps so one row is centred between two empty rows' worth of padding
 * at each end; the centred row is the selection, reported by [onSelect] once the wheel stops ([onMoving] tells whether it is moving, and
 * is set false only after [onSelect] has run). Tapping a row scrolls it to the centre.
 * An outside change of [selected] (a day cut short by a shorter month) scrolls the wheel there.
 */
@Composable
private fun Wheel(
    tag: String,
    count: Int,
    selected: Int,
    rowHeight: Dp,
    onSelect: (Int) -> Unit,
    onMoving: (Boolean) -> Unit,
    label: @Composable (Int) -> String,
    modifier: Modifier = Modifier,
) {
    val c = LocalOmniColors.current
    val state = rememberLazyListState(initialFirstVisibleItemIndex = selected.coerceIn(0, count - 1))
    val scope = rememberCoroutineScope()
    val selectedNow by rememberUpdatedState(selected)
    val onSelectNow by rememberUpdatedState(onSelect)
    val onMovingNow by rememberUpdatedState(onMoving)
    val nearest by remember {
        derivedStateOf {
            val info = state.layoutInfo
            val middle = info.viewportSize.height / 2 - info.beforeContentPadding
            info.visibleItemsInfo.minByOrNull { abs(it.offset + it.size / 2 - middle) }?.index ?: selectedNow
        }
    }
    LaunchedEffect(state) {
        snapshotFlow { state.isScrollInProgress to nearest }.collect { (moving, index) ->
            if (moving) {
                onMovingNow(true)
                return@collect
            }
            // The date is updated before "not moving" is reported, so Choose never reads a stale one.
            onSelectNow(index)
            onMovingNow(false)
            // A wheel that stopped between two rows goes to the nearer one; launched separately because a touch during the correction
            // cancels it, and that cancellation must not end this collector.
            val off = state.centreDelta(index)
            if (off != null && abs(off) > 1) scope.launch { state.animateScrollToItem(index) }
        }
    }
    LaunchedEffect(selected, count) {
        if (!state.isScrollInProgress && nearest != selected.coerceIn(0, count - 1)) state.animateScrollToItem(selected.coerceIn(0, count - 1))
    }
    val shown = label(nearest.coerceIn(0, count - 1))
    LazyColumn(
        state = state,
        flingBehavior = rememberSnapFlingBehavior(state),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(vertical = rowHeight * (VISIBLE_ROWS / 2)),
        modifier = modifier.height(rowHeight * VISIBLE_ROWS).testTag(tag).semantics { stateDescription = shown }
            // The rows fade toward the top and the bottom edge.
            .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
            .drawWithContent {
                drawContent()
                drawRect(
                    Brush.verticalGradient(
                        0f to Color.Black.copy(alpha = 0.2f), 0.3f to Color.Black, 0.7f to Color.Black, 1f to Color.Black.copy(alpha = 0.2f),
                    ),
                    blendMode = BlendMode.DstIn,
                )
            },
    ) {
        itemsIndexed(List(count) { it }) { i, _ ->
            val chosen = i == nearest
            Box(
                Modifier.fillMaxWidth().height(rowHeight).clickable { scope.launch { state.animateScrollToItem(i) } },
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label(i),
                    style = MaterialTheme.typography.titleMedium,
                    color = if (chosen) c.text else c.muted,
                    fontWeight = if (chosen) FontWeight.SemiBold else FontWeight.Normal,
                    textAlign = TextAlign.Center,
                    maxLines = 1,
                )
            }
        }
    }
}
