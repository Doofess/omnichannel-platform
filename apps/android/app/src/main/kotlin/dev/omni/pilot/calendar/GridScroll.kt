package dev.omni.pilot.calendar

/**
 * Where a day or week grid opens, as a dp offset from its top, or null when there is nothing to scroll to.
 *
 * Expo opens at the current time minus half an hour when today is shown, else half an hour above the first block
 * (`apps/mobile/src/appointments/DayTimeline.tsx:63-66`, `apps/mobile/src/calendar/WeekGrid.tsx:114-117`). Android
 * opens the earlier of now minus one hour ([nowTop] - [pxPerHour]) and half an hour above the first appointment
 * ([firstApptTop]), so a session that started this morning is in view without scrolling up. Free windows do not count.
 */
fun gridScrollTarget(nowTop: Float?, firstApptTop: Float?, pxPerHour: Float): Float? {
    val fromNow = nowTop?.let { it - pxPerHour }
    val fromFirst = firstApptTop?.let { it - pxPerHour / 2 }
    return listOfNotNull(fromNow, fromFirst).minOrNull()?.coerceAtLeast(0f)
}
