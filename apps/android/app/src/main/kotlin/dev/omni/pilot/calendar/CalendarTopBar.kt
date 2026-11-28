package dev.omni.pilot.calendar

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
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

/** "November 2026": the month and its year, which is always shown (D539, revising D423), isolated from the month's direction. */
@Composable
private fun monthWithYear(d: LocalDate): String = "${str("calendar.month.${d.monthValue}")} ${isolate(d.year.toString())}"

/**
 * The en dash that joins a title's two months, with a zero-width space after it so a line may end there: the line breaker
 * keeps "July–August" one word. A screen reader is given the title with a plain en dash (its content description).
 */
internal const val TITLE_DASH = "\u2013\u200B"

/**
 * The title of a calendar (D423, D539): the month of the period on show and always its year ("November 2026"). A week across
 * two months of one year gives both joined by [TITLE_DASH] and the year once at the end ("November–December 2026"); across a
 * year end each month keeps its year ("December 2026–January 2027"). The List view shows the selected day's month.
 */
@Composable
fun calendarTitle(view: CalendarView, selected: LocalDate): String {
    if (view == CalendarView.week) {
        val week = JerusalemTime.weekOf(selected)
        val first = week.first()
        val last = week.last()
        if (first.year != last.year) return monthWithYear(first) + TITLE_DASH + monthWithYear(last)
        if (first.monthValue != last.monthValue) return str("calendar.month.${first.monthValue}") + TITLE_DASH + monthWithYear(last)
    }
    return monthWithYear(selected)
}

/**
 * The top row of the staff calendar and a member's appointments (D423, with the swipes of D422): the Appointments icon
 * (D437, decoration, tag `title-icon`; left out when the title would otherwise not fit its two lines) and the month on show as a
 * big bold title on the leading side (a heading for a screen reader, tag `calendar-title`), then, 8 dp apart at the other
 * end, the round 48 dp Today button when [onToday] is given (a button: the soft tone with `onAccentSoft` content, as the arrows, D418 and D533; a calendar mark
 * holding today's day of the month; tag `calendar-today`) and the view pill ([CalendarViewPill], S33; tag
 * `calendar-view-menu`) showing the icon of the view on show; it grows into a panel of Day, Week, Month and List whose rows keep
 * the tags `calendar-view-<view>` and mark the view on show with the soft tone and `selected` semantics. With [people] the pill
 * gets its people segment (S32, D537) and the chosen entry's name shows as one muted line under the title (tag `calendar-person`).
 * With [onSearch] too (S31, D538) the pill has three buttons and the bar takes two lines: the side menu's button, Today and the
 * pill on the first, the title (and the person) over the full width below.
 * The title gives up its icon and then steps down in size (28 to 20 sp, last three and four lines) so that, on a 360 dp phone at the
 * default text size, it is never cut or broken inside a word; narrower phones and larger fonts are issue #225.
 */
@Composable
fun CalendarTopBar(
    view: CalendarView,
    selected: LocalDate,
    onView: (CalendarView) -> Unit,
    onToday: (() -> Unit)?,
    modifier: Modifier = Modifier,
    people: PeopleMenu? = null,
    onSearch: (() -> Unit)? = null,
) {
    val c = LocalOmniColors.current
    val todayWord = str(K.APPOINTMENTS_TODAY)
    val title = calendarTitle(view, selected)
    val titleStyle = MaterialTheme.typography.headlineMedium.copy(fontWeight = FontWeight.Bold)
    val measurer = rememberTextMeasurer()
    val iconRoom = with(LocalDensity.current) { (28.dp + 8.dp).roundToPx() }
    // The side menu's button leads the row on a tab's root screen (S35); a calendar opened anywhere else has none.
    val openMenu = LocalOpenMenu.current
    val titleBox: @Composable (Modifier) -> Unit = { boxModifier ->
        // The icon gives way to a title that needs its room (a week across two months on a narrow phone, or the staff row
        // with the side menu's button, Today and the two-button pill, S32), and then the title steps down from 28 sp to 20 sp
        // on two lines, then to 20 sp on three and last on four, until it reads whole: not cut, and no line ending inside a word. When no
        // step reads whole (a phone narrower than 360 dp or a larger font, issue #225) the last step is shown anyway. The
        // title is measured before anything is drawn, so the icon never shows beside a title it would cut, and the answer
        // follows the width, the text and the font size with nothing remembered.
        BoxWithConstraints(boxModifier) {
            val room = constraints.maxWidth
            fun fits(style: TextStyle, width: Int, lines: Int) = width > 0 &&
                measurer.measure(title, style, TextOverflow.Ellipsis, maxLines = lines, constraints = Constraints(maxWidth = width))
                    .let { !it.hasVisualOverflow && !it.breaksWord(title) }
            val withIcon = fits(titleStyle, room - iconRoom, 2)
            val (style, lines) = if (withIcon) titleStyle to 2 else TITLE_STEPS
                .map { s -> titleStyle.copy(fontSize = s.size.sp, lineHeight = titleStyle.lineHeight * (s.size / titleStyle.fontSize.value)) to s.lines }
                .let { steps -> steps.firstOrNull { (st, n) -> fits(st, room, n) } ?: steps.last() }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (withIcon) {
                    TodayCalendarIcon(rememberTodayDay(), Modifier.testTag("title-icon"), tint = c.text, size = 28.dp)
                }
                Column(Modifier.weight(1f)) {
                    Text(
                        title,
                        color = c.text,
                        style = style,
                        maxLines = lines,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.fillMaxWidth().semantics { heading(); contentDescription = title.replace(TITLE_DASH, "–") }.testTag("calendar-title"),
                    )
                    // The person on show (S32, D537): the people menu's chosen entry, muted, under the title.
                    val person = people?.entries?.firstOrNull { it.tag == people.chosen }
                    if (person != null) {
                        Text(
                            person.name,
                            color = c.muted,
                            style = MaterialTheme.typography.bodyMedium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.fillMaxWidth().testTag("calendar-person"),
                        )
                    }
                }
            }
        }
    }
    val buttons: @Composable () -> Unit = {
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
        CalendarViewPill(view, onView, people = people, onSearch = onSearch)
    }
    if (onSearch != null && people != null) {
        // Search, people and views make a pill of three buttons: the title would have no room beside it, so the buttons take
        // the first line and the title (with the person) the full width of the lines below (S31, D538).
        Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (openMenu != null) MenuButton(openMenu)
                Spacer(Modifier.weight(1f))
                buttons()
            }
            titleBox(Modifier.fillMaxWidth())
        }
    } else {
        Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (openMenu != null) MenuButton(openMenu)
            titleBox(Modifier.weight(1f))
            buttons()
        }
    }
}

/** A size of the title in sp and the lines it may take. */
private class TitleStep(val size: Float, val lines: Int)

/**
 * The title's steps for a title that does not read whole, largest first: its own 28 sp (headline) down to 20 sp on two
 * lines, then 20 sp on three, and 20 sp on four as the last resort (a week across a year end, whose two years take the
 * most room, beside the two-button pill).
 */
private val TITLE_STEPS = listOf(28f, 26f, 24f, 22f, 20f).map { TitleStep(it, 2) } + TitleStep(20f, 3) + TitleStep(20f, 4)

/** Whether a line of this layout of [text] ends inside a word: the break has no space, dash or zero-width space on either side. */
private fun TextLayoutResult.breaksWord(text: String): Boolean =
    (0 until lineCount - 1).any { i -> val end = getLineEnd(i); end in 1 until text.length && text[end - 1] !in " \u2013-\u200B" && text[end] != ' ' }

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
