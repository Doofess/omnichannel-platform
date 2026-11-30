package dev.omni.pilot.ui

import android.content.res.Configuration
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerColors
import androidx.compose.material3.DatePickerDefaults
import androidx.compose.material3.DatePickerState
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SelectableDates
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.Locale

/**
 * The calendar window of a day field (D236, S10): the Material 3 month calendar inside [OmniDialog], over [start], in the app's
 * colours and language. It is the calendar only: no typing mode, no Material title or headline (the window's [title] says which
 * date is being chosen). Days before [min] and after [max] are greyed out and cannot be chosen; both ends can. Choose answers
 * with the chosen day and waits until one is chosen; Cancel and Back close the window only. The ring on today is Material's and
 * follows the device's clock and time zone: it is no limit, and it can sit a day away from a [max] the caller counts in
 * Asia/Jerusalem. Tags: [testTag] (`date-picker`),
 * `<tag>-cancel`, `<tag>-choose`, and the dialog's own `-scrim` and `-close`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OmniDatePickerDialog(
    title: String,
    start: LocalDate,
    min: LocalDate,
    max: LocalDate,
    onChoose: (LocalDate) -> Unit,
    onDismiss: () -> Unit,
    testTag: String = "date-picker",
) {
    val shown = if (max < min) start else start.coerceIn(min, max)
    val lang = LocalStrings.current.lang
    OmniDialog(title = title, onDismiss = onDismiss, testTag = testTag) {
        // The calendar and the words Material speaks itself (its month and year buttons' descriptions) follow the app's language,
        // not the device's.
        PickerLanguage(lang) {
            val state = rememberPickerState(lang, shown, min, max)
            FitWidth {
                DatePicker(
                    state = state,
                    modifier = Modifier.width(PICKER_WIDTH).testTag("$testTag-calendar"),
                    colors = pickerColors(),
                    title = null,
                    headline = null,
                    showModeToggle = false,
                )
            }
            Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OmniButton(str(K.COMMON_CANCEL), onClick = onDismiss, variant = ButtonVariant.Quiet, modifier = Modifier.weight(1f).testTag("$testTag-cancel"))
                OmniButton(
                    str(K.COMMON_CHOOSE),
                    onClick = { state.chosenDay()?.let(onChoose) },
                    enabled = state.selectedDateMillis != null,
                    modifier = Modifier.weight(1f).testTag("$testTag-choose"),
                )
            }
        }
    }
}

private const val DISABLED_ALPHA = 0.45f

/**
 * The calendar in the app's colours (light and dark alike, as [LocalOmniColors] holds the mode): a chosen day or year sits on the
 * accent under `onAccent`; today and the current year are in the text colour, today marked by a ring, never yellow text on white
 * (D143/D144); days outside the range are muted and faint.
 */
@Composable
private fun pickerColors(): DatePickerColors {
    val c = LocalOmniColors.current
    return DatePickerDefaults.colors(
        // The window's own panel shows through (it is translucent in Blur mode).
        containerColor = Color.Transparent,
        titleContentColor = c.text,
        headlineContentColor = c.text,
        weekdayContentColor = c.muted,
        subheadContentColor = c.muted,
        navigationContentColor = c.text,
        yearContentColor = c.text,
        disabledYearContentColor = c.muted.copy(alpha = DISABLED_ALPHA),
        currentYearContentColor = c.text,
        selectedYearContentColor = c.onAccent,
        disabledSelectedYearContentColor = c.onAccent.copy(alpha = DISABLED_ALPHA),
        selectedYearContainerColor = c.accent,
        disabledSelectedYearContainerColor = c.accent.copy(alpha = DISABLED_ALPHA),
        dayContentColor = c.text,
        disabledDayContentColor = c.muted.copy(alpha = DISABLED_ALPHA),
        selectedDayContentColor = c.onAccent,
        disabledSelectedDayContentColor = c.onAccent.copy(alpha = DISABLED_ALPHA),
        selectedDayContainerColor = c.accent,
        disabledSelectedDayContainerColor = c.accent.copy(alpha = DISABLED_ALPHA),
        todayContentColor = c.text,
        todayDateBorderColor = c.text,
        dividerColor = c.border,
    )
}

/**
 * The width the Material calendar lays itself out in: seven 48 dp days between 12 dp edges. The window's content is narrower on
 * a phone (a 360 dp phone leaves 296 dp inside the window's margins and padding), and the calendar does not shrink to fit: its
 * last weekday would fall outside it.
 */
internal val PICKER_WIDTH = 360.dp

/**
 * Lays [content] out at [PICKER_WIDTH] and, where the room is narrower, draws it smaller by the same factor: dp shrink with the
 * room (the days stay in their seven columns), and the font scale grows back by it, so the text keeps its size. Where the room
 * is [PICKER_WIDTH] or wider it is not scaled.
 */
@Composable
private fun FitWidth(content: @Composable () -> Unit) {
    BoxWithConstraints(Modifier.fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
        val scale = (maxWidth / PICKER_WIDTH).coerceAtMost(1f)
        val density = LocalDensity.current
        if (scale >= 1f) {
            content()
        } else {
            CompositionLocalProvider(LocalDensity provides Density(density.density * scale, density.fontScale / scale), content = content)
        }
    }
}

/** The day the picker holds, or null while nothing is chosen. */
@OptIn(ExperimentalMaterial3Api::class)
private fun DatePickerState.chosenDay(): LocalDate? = selectedDateMillis?.let(::pickerMillisToDay)

/** The picker works in UTC midnights: a day is its UTC midnight in milliseconds. Never the device zone. */
internal fun dayToPickerMillis(day: LocalDate): Long = day.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()

/** The day of a picker value, read in UTC only, so a device west of UTC does not get the day before. */
internal fun pickerMillisToDay(millis: Long): LocalDate = Instant.ofEpochMilli(millis).atZone(ZoneOffset.UTC).toLocalDate()

/** Days from [min] to [max], both ends included, and the years they touch. */
@OptIn(ExperimentalMaterial3Api::class)
internal fun selectableBetween(min: LocalDate, max: LocalDate): SelectableDates = object : SelectableDates {
    override fun isSelectableDate(utcTimeMillis: Long): Boolean = pickerMillisToDay(utcTimeMillis) in min..max

    override fun isSelectableYear(year: Int): Boolean = year in min.year..max.year
}

/**
 * The calendar's locale for the app's language. `en-IL`, not `en-GB` or `en-US`: Israel's week starts on Sunday in both
 * languages, and the region sets the first day of the week.
 */
internal fun pickerLocale(lang: Lang): Locale = Locale.forLanguageTag(if (lang == Lang.he) "he-IL" else "en-IL")

/**
 * The picker's state in the app's language: material3 1.5.0's public `DatePickerState(locale, ...)` factory takes the locale
 * itself (month and weekday names, the first day of the week, the day buttons' texts), so nothing restricted is provided. Kept
 * across recomposition and a configuration change like `rememberDatePickerState` keeps it (the chosen day and the month on
 * show) for as long as the window is open, and made again only when the language changes: like `rememberDatePickerState`, it
 * keeps the day it opened on and the range it was made with, so a caller's range that moves while the window is open (the Sales
 * To picker's today, at midnight) does not drop a day the person has just tapped.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun rememberPickerState(lang: Lang, shown: LocalDate, min: LocalDate, max: LocalDate): DatePickerState {
    val locale = pickerLocale(lang)
    val years = minOf(min.year, shown.year)..maxOf(max.year, shown.year)
    val selectable = remember(min, max) { selectableBetween(min, max) }
    val saver = remember(locale, years, selectable) {
        Saver<DatePickerState, List<Long?>>(
            save = { arrayListOf(it.selectedDateMillis, it.displayedMonthMillis) },
            restore = { saved ->
                DatePickerState(
                    locale = locale,
                    initialSelectedDateMillis = saved[0],
                    initialDisplayedMonthMillis = saved[1],
                    yearRange = years,
                    selectableDates = selectable,
                )
            },
        )
    }
    return rememberSaveable(lang, saver = saver) {
        DatePickerState(
            locale = locale,
            initialSelectedDateMillis = dayToPickerMillis(shown),
            yearRange = years,
            selectableDates = selectable,
        )
    }
}

/**
 * Runs [content] with [LocalConfiguration] and [LocalContext] in the app's language: the calendar's own locale comes from its
 * state ([rememberPickerState]), and Material reads its own texts (the month and year button's description, the month arrows)
 * from the context's resources, which this makes the app's, not the device's.
 */
@Composable
internal fun PickerLanguage(lang: Lang, content: @Composable () -> Unit) {
    val base = LocalContext.current
    val current = LocalConfiguration.current
    val config = remember(current, lang) {
        Configuration(current).apply { setLocale(pickerLocale(lang)) }
    }
    val context = remember(base, config) { base.createConfigurationContext(config) }
    CompositionLocalProvider(
        LocalConfiguration provides config,
        LocalContext provides context,
        content = content,
    )
}
