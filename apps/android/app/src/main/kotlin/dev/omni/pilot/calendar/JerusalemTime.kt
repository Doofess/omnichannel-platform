package dev.omni.pilot.calendar

import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId

/** A span of time as two instants in `Instant.toString()` form. */
data class Range(val from: String, val to: String)

/** Every instant is read and bucketed in Asia/Jerusalem through wall-clock fields, never the device zone. */
object JerusalemTime {
    val ZONE: ZoneId = ZoneId.of("Asia/Jerusalem")

    private const val MAX_CALENDAR_HOURS = 744 // the server's cap on one calendar request: 31 x 24 hours of raw time

    private fun wall(iso: String): LocalDateTime = Instant.parse(iso).atZone(ZONE).toLocalDateTime()

    private fun midnight(d: LocalDate): String = d.atStartOfDay(ZONE).toInstant().toString()

    /** The Jerusalem date of `now`. */
    fun today(now: Instant = Instant.now()): LocalDate = now.atZone(ZONE).toLocalDate()

    /** The Jerusalem date of an instant. */
    fun localDate(iso: String): LocalDate = wall(iso).toLocalDate()

    /** The seven dates of the week containing `d`, from Sunday. */
    fun weekOf(d: LocalDate): List<LocalDate> {
        val sunday = d.minusDays((d.dayOfWeek.value % 7).toLong())
        return List(7) { sunday.plusDays(it.toLong()) }
    }

    /** Local midnight to the next local midnight, as instants. */
    fun dayRange(d: LocalDate): Range = Range(midnight(d), midnight(d.plusDays(1)))

    /** Midnight of `first` to the midnight after `lastInclusive`. */
    fun rangeOf(first: LocalDate, lastInclusive: LocalDate): Range = Range(midnight(first), midnight(lastInclusive.plusDays(1)))

    /**
     * Splits a period into consecutive requests of at most 744 hours, each ending on a local midnight. A 31-day month
     * that holds the autumn clock change spans 745 hours, so it cannot be asked for in one request.
     */
    fun capRange(r: Range): List<Range> {
        val hours = Duration.between(Instant.parse(r.from), Instant.parse(r.to)).toMillis() / 3_600_000.0
        if (hours <= MAX_CALENDAR_HOURS) return listOf(Range(r.from, r.to))
        val start = localDate(r.from)
        val end = localDate(r.to)
        val days = end.toEpochDay() - start.toEpochDay()
        val mid = midnight(start.plusDays(days / 2))
        return capRange(Range(r.from, mid)) + capRange(Range(mid, r.to))
    }

    /** Minutes since local 00:00 of `d` by wall clock; negative before it and above 1440 after it. */
    fun minutesFromDayStart(iso: String, d: LocalDate): Double =
        Duration.between(d.atStartOfDay(), wall(iso)).toMillis() / 60_000.0

    /** `HH:mm` on the Jerusalem wall clock. */
    fun formatTime(iso: String): String {
        val w = wall(iso)
        return "%02d:%02d".format(w.hour, w.minute)
    }

    /** `HH:mm–HH:mm` with an en dash. */
    fun formatRange(startIso: String, endIso: String): String = "${formatTime(startIso)}–${formatTime(endIso)}"
}
