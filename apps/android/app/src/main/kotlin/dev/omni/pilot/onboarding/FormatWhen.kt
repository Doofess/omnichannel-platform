package dev.omni.pilot.onboarding

import dev.omni.pilot.strings.Lang
import dev.omni.pilot.ui.isolate
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * The branch time of an ISO instant: "26 באוקטובר, 16:00" (Asia/Jerusalem). The time is an LTR isolate; an unreadable
 * value is shown as it came.
 */
fun formatWhen(iso: String, lang: Lang): String =
    try {
        val at = Instant.parse(iso).atZone(ZoneId.of("Asia/Jerusalem"))
        val day = DateTimeFormatter.ofPattern("d MMMM", if (lang == Lang.he) Locale.forLanguageTag("he-IL") else Locale.UK).format(at)
        "$day, ${isolate(DateTimeFormatter.ofPattern("HH:mm", Locale.UK).format(at))}"
    } catch (_: Exception) {
        iso
    }
