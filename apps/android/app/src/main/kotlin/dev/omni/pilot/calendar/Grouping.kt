package dev.omni.pilot.calendar

import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.OfferedStart
import java.time.LocalDate

/** Appointments that start on one local date. */
data class DayGroup(val day: LocalDate, val items: List<Appointment>)

/** Appointments grouped by their local (Asia/Jerusalem) start date, in the order given. */
fun groupByDay(appts: List<Appointment>): List<DayGroup> {
    val groups = mutableListOf<Pair<LocalDate, MutableList<Appointment>>>()
    for (a in appts) {
        val day = JerusalemTime.localDate(a.starts_at)
        val last = groups.lastOrNull()
        if (last != null && last.first == day) last.second.add(a) else groups.add(day to mutableListOf(a))
    }
    return groups.map { DayGroup(it.first, it.second) }
}

/** The weeks (Sunday to Saturday) that cover a month, as lists of seven dates; days of the neighbouring months fill the ends. */
fun weeksOfMonth(year: Int, month: Int): List<List<LocalDate>> {
    val first = LocalDate.of(year, month, 1)
    val last = first.plusMonths(1).minusDays(1)
    val start = first.minusDays((first.dayOfWeek.value % 7).toLong())
    val end = last.plusDays((6 - last.dayOfWeek.value % 7).toLong())
    val count = (end.toEpochDay() - start.toEpochDay()).toInt() + 1
    return List(count / 7) { w -> List(7) { start.plusDays((w * 7 + it).toLong()) } }
}

/** The server's offered starts grouped by Jerusalem date, order kept. */
fun startsByDay(offered: List<OfferedStart>): Map<LocalDate, List<OfferedStart>> =
    offered.groupBy { JerusalemTime.localDate(it.starts_at) }
