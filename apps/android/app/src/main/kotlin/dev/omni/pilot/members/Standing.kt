package dev.omni.pilot.members

import dev.omni.pilot.api.model.SeriesWriteResult
import dev.omni.pilot.api.model.StandingOccurrence
import dev.omni.pilot.api.model.StandingOccurrenceOutcome
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.strings.formFor
import dev.omni.pilot.ui.isolate
import java.time.LocalDate

/**
 * Pure helpers for standing weekly times (port of `client-core/standing.ts`). Weekday 0 is Sunday and `local_time` is shown
 * as sent: nothing here reads a clock, zone or locale, so the device cannot change a label.
 */
object Standing {
    const val MIN_MINUTES = 15
    const val MAX_MINUTES = 240
    const val STEP_MINUTES = 15

    /** The 30-minute grid a standing time may start on (D169): 06:00 to 22:30, 34 entries. */
    val GRID: List<String> = (6 * 60..22 * 60 + 30 step 30).map { "%02d:%02d".format(it / 60, it % 60) }

    /** The nearest multiple of 15 inside 15..240 (halves round up, as `Math.round` does). */
    fun clampMinutes(n: Int): Int {
        val stepped = Math.floorDiv(2 * n + STEP_MINUTES, 2 * STEP_MINUTES) * STEP_MINUTES
        return stepped.coerceIn(MIN_MINUTES, MAX_MINUTES)
    }

    /** "יום א׳ 19:00 · 60 דקות" (Hebrew) or "Sun 19:00 · 60 min". */
    fun formatSlot(weekday: Int, localTime: String, minutes: Int, ctx: StringContext): String =
        "${Strings.t("appointments.weekdayShort.$weekday", ctx)} $localTime · ${Strings.t(K.STANDING_SLOT_MINUTES, ctx, mapOf("n" to minutes))}"

    /** The catalog key of a skip reason's own copy, or null when the shared error text covers the code. */
    fun ownSkipKey(code: String?): String? = when (code) {
        "MEMBER_OVERLAP" -> K.STANDING_SKIP_MEMBER_OVERLAP
        "TYPE_DISABLED" -> K.STANDING_SKIP_TYPE_DISABLED
        else -> null
    }

    /**
     * Words for the reason code of a skipped occurrence: its own copy in the member's form of address (it names the
     * member), otherwise the shared error text.
     */
    fun skipText(code: String?, memberForm: String?, ctx: StringContext): String {
        val own = ownSkipKey(code)
        return if (own != null) Strings.tAbout(formFor(memberForm), own, ctx) else resolveError(code ?: "UNKNOWN", ctx)
    }

    /** A date with its year ("8 בנובמבר 2027"), never `YYYY-MM-DD` (D237): the same text as `longDate`, outside a composition. */
    private fun dateWords(d: LocalDate, ctx: StringContext): String = Strings.t(
        K.CALENDAR_LONG_DATE, ctx,
        mapOf(
            "day" to isolate(d.dayOfMonth.toString()),
            "month" to Strings.t("calendar.month.${d.monthValue}", ctx),
            "year" to isolate(d.year.toString()),
        ),
    )

    /** "Skipped on <date>: <reason>" for one occurrence. */
    fun skippedLine(o: StandingOccurrence, memberForm: String?, ctx: StringContext): String {
        val date = runCatching { dateWords(LocalDate.parse(o.local_date), ctx) }.getOrDefault(o.local_date)
        return Strings.t(K.STANDING_SKIPPED, ctx, mapOf("date" to date, "reason" to skipText(o.reason, memberForm, ctx)))
    }

    /** The occurrences of [list] that were skipped, in order. */
    fun skipped(list: List<StandingOccurrence>?): List<StandingOccurrence> = list.orEmpty().filter { it.outcome == StandingOccurrenceOutcome.SKIPPED }

    /** How many sessions the write booked, as a line: one has its own wording. */
    fun bookedLine(result: SeriesWriteResult, ctx: StringContext): String {
        val n = result.occurrences.orEmpty().count { it.outcome == StandingOccurrenceOutcome.BOOKED }
        return if (n == 1) Strings.t(K.STANDING_SUMMARY_BOOKED_ONE, ctx) else Strings.t(K.STANDING_SUMMARY_BOOKED, ctx, mapOf("n" to n))
    }

    /** How many sessions the write cancelled, as a line. */
    fun cancelledLine(result: SeriesWriteResult, ctx: StringContext): String {
        val n = result.cancelled?.size ?: 0
        return if (n == 1) Strings.t(K.STANDING_SUMMARY_CANCELLED_ONE, ctx) else Strings.t(K.STANDING_SUMMARY_CANCELLED, ctx, mapOf("n" to n))
    }

    /** The summary after a save: booked, cancelled (only when any), then each skipped date with its reason. */
    fun summaryLines(result: SeriesWriteResult, memberForm: String?, ctx: StringContext): List<String> = buildList {
        add(bookedLine(result, ctx))
        if (!result.cancelled.isNullOrEmpty()) add(cancelledLine(result, ctx))
        for (o in skipped(result.occurrences)) add(skippedLine(o, memberForm, ctx))
    }

    /**
     * Announces a successful save or stop: the members it touched, then every appointment booked or cancelled (the series
     * id when there are none, so the calendar and Home still look again).
     */
    internal fun announce(memberIds: List<String>, seriesId: String, result: SeriesWriteResult) {
        val ids = result.occurrences.orEmpty().filter { it.outcome == StandingOccurrenceOutcome.BOOKED }.mapNotNull { it.appointment_id } +
            result.cancelled.orEmpty()
        MemberChanges.changed(*memberIds.distinct().toTypedArray())
        for (id in ids.ifEmpty { listOf(seriesId) }) AppointmentChanges.changed(id)
    }
}
