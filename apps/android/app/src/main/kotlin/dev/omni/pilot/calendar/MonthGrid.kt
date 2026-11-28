package dev.omni.pilot.calendar

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.Tour
import dev.omni.pilot.appointments.blockLook
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.tours.guestFirstName
import dev.omni.pilot.tours.tourSwatch
import dev.omni.pilot.ui.theme.LocalOmniColors
import dev.omni.pilot.ui.theme.Palette
import java.time.Instant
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
 * The number at the top of a day cell (D423): the day of the month, or on the 1st (in the month or a neighbour) the day
 * with its short month name ("1 בנוב׳", "1 Nov"), which shrinks to fit a narrow cell. It is muted on a neighbour's day and
 * sits on the accent (a 24 dp circle, or a pill as tall for the 1st) with `onAccent` text when it is today, tag `month-today`.
 */
@Composable
internal fun MonthDayNumber(d: LocalDate, isToday: Boolean, inMonth: Boolean) {
    val c = LocalOmniColors.current
    val first = d.dayOfMonth == 1
    val text = if (first) {
        str(K.CALENDAR_MONTH_FIRST_DAY, "day" to d.dayOfMonth, "month" to str("calendar.monthShort.${d.monthValue}"))
    } else {
        d.dayOfMonth.toString()
    }
    val size = numberSize()
    Box(
        Modifier.height(size).widthIn(min = size).clip(RoundedCornerShape(size / 2))
            .background(if (isToday) c.accent else Color.Transparent)
            .then(if (isToday) Modifier.testTag("month-today") else Modifier)
            .padding(horizontal = if (first) 4.dp else 0.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text,
            color = if (isToday) c.onAccent else if (inMonth) c.text else c.muted,
            fontSize = 14.sp, lineHeight = 14.sp,
            // The 1st's label ("1 בספט׳", "1 Sep") shrinks only as far as its cell needs, down to 9 sp on a narrow phone.
            autoSize = if (first) TextAutoSize.StepBased(minFontSize = 9.sp, maxFontSize = 14.sp, stepSize = 0.5.sp) else null,
            fontWeight = if (isToday) FontWeight.Bold else FontWeight.Normal,
            maxLines = 1, softWrap = false,
            style = if (first) TextStyle.Default else LtrStyle,
        )
    }
}

/** What a month line says: the start time, or the first name of the member (a tour's guest). */
enum class MonthLabel { Time, FirstName }

/** One appointment or tour of a month cell, reduced to what its chip draws. */
private class MonthItem(val id: String, val startsAt: String, val appt: Appointment?, val tour: Tour?)

private val LtrStyle = TextStyle(textDirection = TextDirection.Ltr)

/** The muted "+N" of the items a month cell has no room for. */
@Composable
private fun MoreCount(text: String, modifier: Modifier = Modifier) {
    Text(
        text, modifier, color = LocalOmniColors.current.muted, fontSize = 11.sp, lineHeight = 11.sp, fontWeight = FontWeight.Bold,
        maxLines = 1, softWrap = false, style = LtrStyle,
    )
}

private val LETTERS_HEIGHT = 28.dp
private val LETTERS_LINE = 20.sp
private val MIN_WEEK = 64.dp
private val NUMBER_SIZE = 24.dp

/** The number's pill is 24 dp, and taller once the reader's font is larger than the default (14 sp text at 1.4 line height). */
@Composable
private fun numberSize() = with(LocalDensity.current) { maxOf(NUMBER_SIZE, (14.sp * 1.4f).toDp()) }
private val CHIP_GAP = 2.dp

/**
 * A month as one continuous grid, Sunday first, in the manner of Outlook's month (D421, D423): the weekday letters (28 dp, 14 sp, cells of the grid with the same 0.5 dp lines, tags `month-weekday-<i>`), then
 * the weeks, all the same height, `(height - letters) / weeks` (the letters' row is 28 dp, taller under a larger font) and at least 64 dp, so a taller box gives taller cells and a
 * shorter one scrolls. A cell has 0.5 dp lines like the week grid and the `surface` fill when it is the selected day of
 * the month; its number sits at the top centre, ([MonthDayNumber]: the 1st reads with its short month name, today is on the accent). Below it one 18 dp line (12 sp) per
 * appointment or tour of that Jerusalem day, in start order (ties by id): a tint of the item's colour with a bar on the
 * leading edge and its start time, or with [label] = [MonthLabel.FirstName] the first name (D533: "Dana", "Dana+" for a couples session, "◆ Noa" for a tour, the time when there is no name; a cancelled one on `surface` with a muted bar and a struck label; with [MonthLabel.Time] a tour shows its time like any
 * appointment, its violet bar tells it apart). When the chips do not all fit the last line reads "+N", N being the items left out plus the one line that
 * made room. The days of the neighbouring months keep a muted number, no chips and no tap. A day says its count to a
 * screen reader; a tap on a day calls [onDay]. [endReserve] is the corner the floating add button covers at the end of the last week: the cells under it count their lines from a shorter week, so "+N" shows sooner instead of a line being hidden. Tags: `month-grid`, `month-week-<w>`, `month-day-<date>`, `month-today`,
 * `month-chip-<id>`, `month-more-<date>`.
 */
@Composable
fun MonthGrid(
    year: Int,
    month: Int,
    appts: List<Appointment>,
    selected: LocalDate,
    onDay: (LocalDate) -> Unit,
    modifier: Modifier = Modifier,
    tours: List<Tour> = emptyList(),
    label: MonthLabel = MonthLabel.Time,
    endReserve: DpSize = DpSize.Zero,
) {
    val c = LocalOmniColors.current
    val today = JerusalemTime.today()
    val weeks = remember(year, month) { weeksOfMonth(year, month) }
    val byDay = remember(appts, tours) {
        val all = appts.map { MonthItem(it.id, it.starts_at, it, null) } + tours.map { MonthItem(it.id, it.starts_at, null, it) }
        all.groupBy { JerusalemTime.localDate(it.startsAt) }
            .mapValues { (_, items) -> items.sortedWith(compareBy<MonthItem>({ Instant.parse(it.startsAt) }, { it.id })) }
    }
    // A line is 18 dp, and taller once the reader's font is larger than the default.
    val chipHeight = with(LocalDensity.current) { maxOf(18.dp, (12.sp * 1.4f).toDp()) }
    // The weekday letters' row is 28 dp, and taller once the reader's font is larger than the default: their 20 sp line
    // and 4 dp of air.
    val lettersHeight = with(LocalDensity.current) { maxOf(LETTERS_HEIGHT, LETTERS_LINE.toDp() + 4.dp) }
    BoxWithConstraints(modifier.fillMaxWidth().testTag("month-grid")) {
        val weekHeight = if (constraints.hasBoundedHeight) maxOf(MIN_WEEK, (maxHeight - lettersHeight) / weeks.size) else MIN_WEEK
        // The room for lines in a week of height h: under the number, less the cell's padding.
        val number = numberSize()
        fun linesIn(h: Dp) = (((h - number - 6.dp + CHIP_GAP) / (chipHeight + CHIP_GAP)).toInt()).coerceAtLeast(0)
        val lines = linesIn(weekHeight)
        // The cells under the floating button, in the last week at the end edge, have less room.
        val cellWidth = maxWidth / 7
        val reserved = linesIn(weekHeight - endReserve.height)
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState())) {
            Row(Modifier.fillMaxWidth().height(lettersHeight)) {
                for (i in 0..6) {
                    Box(
                        Modifier.weight(1f).fillMaxHeight().border(0.5.dp, c.border).testTag("month-weekday-$i"),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(str("appointments.weekdayLetter.$i"), color = c.muted, fontSize = 14.sp, lineHeight = LETTERS_LINE)
                    }
                }
            }
            weeks.forEachIndexed { w, week ->
                Row(Modifier.fillMaxWidth().height(weekHeight).testTag("month-week-$w")) {
                    week.forEachIndexed { col, d ->
                        val underButton = w == weeks.lastIndex && endReserve.width > 0.dp && cellWidth * (6 - col) < endReserve.width
                        val cellLines = if (underButton) reserved else lines
                        val inMonth = d.year == year && d.monthValue == month
                        val items = if (inMonth) byDay[d].orEmpty() else emptyList()
                        val isSelected = d == selected && inMonth
                        val isToday = d == today && inMonth
                        val countText = when (items.size) {
                            0 -> str(K.CALENDAR_EMPTY_DAY)
                            1 -> str(K.CALENDAR_COUNT_ONE)
                            else -> str(K.CALENDAR_COUNT, "n" to items.size)
                        }
                        val spoken = if (inMonth) "${dayLabel(d)}, $countText" else dayLabel(d)
                        Column(
                            Modifier.weight(1f).fillMaxHeight()
                                .background(if (isSelected) c.surface else c.bg)
                                .border(0.5.dp, c.border)
                                .let { if (inMonth) it.clickable(role = Role.Button) { onDay(d) } else it.alpha(0.4f).semantics { disabled() } }
                                .semantics { contentDescription = spoken }
                                .testTag("month-day-$d")
                                .padding(top = 2.dp, bottom = 2.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(CHIP_GAP),
                        ) {
                            // No line fits (the end cell of a short last week, under the floating button): the count sits beside the day
                            // number, on its start side, away from the button, instead of being drawn under it; side by side, a two-digit count
                            // never runs into the number.
                            val countByNumber = items.isNotEmpty() && cellLines == 0
                            if (countByNumber) {
                                Row(
                                    Modifier.fillMaxWidth().height(number),
                                    horizontalArrangement = Arrangement.spacedBy(2.dp, Alignment.CenterHorizontally),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    MoreCount("+${items.size}", Modifier.testTag("month-more-$d"))
                                    MonthDayNumber(d, isToday, inMonth)
                                }
                            } else {
                                MonthDayNumber(d, isToday, inMonth)
                            }
                            if (items.isNotEmpty() && !countByNumber) {
                                val overflow = items.size > cellLines
                                val shown = if (overflow) (cellLines - 1).coerceAtLeast(0) else items.size
                                Column(Modifier.fillMaxWidth().padding(horizontal = 2.dp), verticalArrangement = Arrangement.spacedBy(CHIP_GAP)) {
                                    for (item in items.take(shown)) MonthChip(item, chipHeight, label)
                                    if (overflow) {
                                        Box(
                                            Modifier.fillMaxWidth().height(chipHeight).testTag("month-more-$d"),
                                            contentAlignment = Alignment.Center,
                                        ) {
                                            MoreCount("+${items.size - shown}")
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/** One line of a day cell: the colour's tint, a bar on the leading edge, and its [label] (the start time or the first name). */
@Composable
private fun MonthChip(item: MonthItem, height: Dp, label: MonthLabel) {
    val c = LocalOmniColors.current
    val appt = item.appt
    val tour = item.tour
    val cancelled: Boolean
    val fill: Color
    val bar: Color
    if (appt != null) {
        val look = blockLook(appt)
        cancelled = look.cancelled
        fill = look.fill
        bar = look.bar
    } else {
        val swatch = tourSwatch(tour!!)
        cancelled = false
        fill = swatch.copy(alpha = Palette.BLOCK_TINT)
        bar = swatch
    }
    val time = JerusalemTime.formatTime(item.startsAt)
    val name = if (label == MonthLabel.FirstName) firstName(item) else null
    Row(
        Modifier.fillMaxWidth().height(height).clip(RoundedCornerShape(4.dp)).background(fill)
            .testTag("month-chip-${item.id}"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.width(3.dp).fillMaxHeight().background(bar))
        Text(
            name ?: time,
            color = c.text, fontSize = 12.sp, lineHeight = 12.sp, fontWeight = FontWeight.Bold,
            textDecoration = if (cancelled) TextDecoration.LineThrough else null,
            maxLines = 1, overflow = if (name != null) TextOverflow.Ellipsis else TextOverflow.Clip, softWrap = name != null,
            // A time reads left to right; a name takes the direction of its own letters.
            style = if (name != null) TextStyle.Default else LtrStyle,
            modifier = Modifier.padding(horizontal = 3.dp),
        )
    }
}

/** The first whitespace-separated word of [name], or null when it has none. */
// Cut at the first whitespace of any kind (a no-break space too), as `Tour.guestFirstName` and the Windows app cut a name.
private fun firstWord(name: String?): String? = name?.trim()?.takeWhile { !it.isWhitespace() }?.takeIf { it.isNotEmpty() }

/** A month line's name: the member's first name ("+" after it for a couples session), "◆ " and the guest's first name for a tour; null when there is none (no name, or a guest erased by D398). */
private fun firstName(item: MonthItem): String? {
    item.appt?.let { a -> return firstWord(a.member.display_name)?.let { if (a.partner_member_id != null) "$it+" else it } }
    return item.tour?.guestFirstName()?.let { "◆ $it" }
}
