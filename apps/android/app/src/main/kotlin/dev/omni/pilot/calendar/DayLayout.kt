package dev.omni.pilot.calendar

import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.FreeWindow
import dev.omni.pilot.api.model.Tour
import java.time.LocalDate

/** One hour in the Day and Week grids, in dp: the same number as the Windows `PX_PER_HOUR` (D517). */
const val GRID_HOUR_DP = 144f

/** One block on the day timeline: an appointment or a free window, with its pixel position. */
data class LayoutItem(
    val kind: Kind,
    val id: String,
    val top: Float,
    val height: Float,
    val startsAt: String,
    val endsAt: String,
    val state: String?,
    val appt: Appointment?,
    /** The tour of a [Kind.Tour] item. */
    val tour: Tour? = null,
) {
    enum class Kind { Appt, Free, Tour }
}

/** The placed blocks plus how many appointments lie wholly before and after the visible span. */
data class DayLayout(val items: List<LayoutItem>, val hiddenBefore: Int, val hiddenAfter: Int)

/**
 * Positions one day's appointments and free windows on the timeline. A block is clipped to the span; one wholly outside
 * is dropped, and a dropped appointment is counted so the screen can say how many are out of view.
 */
fun layoutDay(
    d: LocalDate,
    appts: List<Appointment>,
    free: List<FreeWindow>,
    startHour: Int,
    endHour: Int,
    pxPerHour: Float,
    tours: List<Tour> = emptyList(),
): DayLayout {
    val spanStart = startHour * 60.0
    val spanEnd = endHour * 60.0
    val px = pxPerHour / 60.0
    val items = mutableListOf<LayoutItem>()
    var hiddenBefore = 0
    var hiddenAfter = 0

    fun place(kind: LayoutItem.Kind, id: String, startsAt: String, endsAt: String, state: String?, appt: Appointment?, tour: Tour? = null) {
        val s = JerusalemTime.minutesFromDayStart(startsAt, d)
        val e = JerusalemTime.minutesFromDayStart(endsAt, d)
        if (e <= 0 || s >= 1440) return // not on this day
        val cs = maxOf(s, spanStart)
        val ce = minOf(e, spanEnd)
        if (ce <= cs) {
            if (kind == LayoutItem.Kind.Appt) {
                if (e <= spanStart) hiddenBefore += 1 else hiddenAfter += 1
            }
            return
        }
        items.add(LayoutItem(kind, id, ((cs - spanStart) * px).toFloat(), ((ce - cs) * px).toFloat(), startsAt, endsAt, state, appt, tour))
    }

    for (a in appts) place(LayoutItem.Kind.Appt, a.id, a.starts_at, a.ends_at, a.status.value, a)
    for (t in tours) place(LayoutItem.Kind.Tour, t.id, t.starts_at, t.ends_at, t.status.value, null, t)
    free.forEachIndexed { i, w -> place(LayoutItem.Kind.Free, "${w.window_id ?: w.period_id}:$i", w.starts_at, w.ends_at, w.state.value, null) }
    return DayLayout(items.sortedBy { it.top }, hiddenBefore, hiddenAfter)
}
