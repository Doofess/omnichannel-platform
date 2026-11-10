package dev.omni.pilot.tours

import dev.omni.pilot.calendar.JerusalemTime
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZonedDateTime

/** A tour lasts exactly ten minutes (D382, D396). */
const val TOUR_MINUTES = 10

/** A tour starts on a five-minute mark in Asia/Jerusalem. */
const val TOUR_MARK_MINUTES = 5

private const val LAST_MARK = 24 * 60 - TOUR_MARK_MINUTES

/** The five-minute mark at or before [now]: a walk-in at 10:07 is booked 10:05-10:15 (the server never accepts an earlier start). */
fun currentTourMark(now: Instant): Instant {
    val step = TOUR_MARK_MINUTES * 60L
    return Instant.ofEpochSecond(Math.floorDiv(now.epochSecond, step) * step)
}

/** A start picked on the form: a Jerusalem day and the minute of that day (a multiple of five). */
data class TourSlot(val day: LocalDate, val minutes: Int) {
    private fun at(minute: Int): ZonedDateTime = ZonedDateTime.of(day, LocalTime.of(minute / 60, minute % 60), JerusalemTime.ZONE)

    fun startsAt(): Instant = at(minutes).toInstant()

    fun endsAt(): Instant = startsAt().plusSeconds(TOUR_MINUTES * 60L)

    /** `10:05-10:15`, as in `tours.range`. */
    fun rangeText(): String = "${JerusalemTime.formatTime(startsAt().toString())}-${JerusalemTime.formatTime(endsAt().toString())}"

    /** [marks] five-minute steps later (or earlier), kept inside the day. */
    fun step(marks: Int): TourSlot = copy(minutes = (minutes + marks * TOUR_MARK_MINUTES).coerceIn(0, LAST_MARK))

    fun onDay(d: LocalDate): TourSlot = copy(day = d)

    companion object {
        /** The slot of the instant's own five-minute mark. */
        fun ofMark(now: Instant): TourSlot {
            val local = currentTourMark(now).atZone(JerusalemTime.ZONE)
            return TourSlot(local.toLocalDate(), local.hour * 60 + local.minute)
        }

        /** The slot of a server instant (a tour's own start, or the next free start). */
        fun of(iso: String): TourSlot = ofMark(Instant.parse(iso))
    }
}
