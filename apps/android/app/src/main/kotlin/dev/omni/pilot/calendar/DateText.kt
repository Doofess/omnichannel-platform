package dev.omni.pilot.calendar

import androidx.compose.runtime.Composable
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.isolate
import java.time.LocalDate

/** Numbers stay left to right inside right-to-left text. */
private fun ltr(n: Int) = isolate(n.toString())

/** A date as words ("יום שני, 3 בנובמבר"), never `YYYY-MM-DD` (D237). */
@Composable
fun dateText(d: LocalDate): String = dayLabel(d)

/** A date with its year ("30 באוקטובר 2027"), for dates that could be read as this year's. */
@Composable
fun longDate(d: LocalDate): String =
    str(K.CALENDAR_LONG_DATE, "day" to ltr(d.dayOfMonth), "month" to str("calendar.month.${d.monthValue}"), "year" to ltr(d.year))

/** "November 2026", the title of a month. */
@Composable
fun monthTitle(year: Int, month: Int): String =
    str(K.CALENDAR_MONTH_YEAR, "month" to str("calendar.month.$month"), "year" to ltr(year))

/** The title of a week of [days]: "1–7 November 2026", across months or years when it does. */
@Composable
fun weekTitle(days: List<LocalDate>): String {
    val first = days.first()
    val last = days.last()
    val firstMonth = str("calendar.month.${first.monthValue}")
    val lastMonth = str("calendar.month.${last.monthValue}")
    return when {
        first.year != last.year -> str(
            K.CALENDAR_WEEK_ACROSS_YEARS,
            "from" to ltr(first.dayOfMonth), "fromMonth" to firstMonth, "fromYear" to ltr(first.year),
            "to" to ltr(last.dayOfMonth), "toMonth" to lastMonth, "toYear" to ltr(last.year),
        )
        first.monthValue != last.monthValue -> str(
            K.CALENDAR_WEEK_ACROSS_MONTHS,
            "from" to ltr(first.dayOfMonth), "fromMonth" to firstMonth,
            "to" to ltr(last.dayOfMonth), "toMonth" to lastMonth, "year" to ltr(last.year),
        )
        else -> str(
            K.CALENDAR_WEEK_SAME_MONTH,
            "from" to ltr(first.dayOfMonth), "to" to ltr(last.dayOfMonth), "month" to firstMonth, "year" to ltr(first.year),
        )
    }
}
