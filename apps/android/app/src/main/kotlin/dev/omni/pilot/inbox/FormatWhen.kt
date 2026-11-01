package dev.omni.pilot.inbox

import dev.omni.pilot.strings.Lang
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private val BRANCH_ZONE: ZoneId = ZoneId.of("Asia/Jerusalem")
private val LRI = 0x2066.toChar().toString()
private val PDI = 0x2069.toChar().toString()
private val TIME: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm", Locale.ENGLISH)

/**
 * Day and month in words plus the time, in branch time: "26 באוקטובר, 16:00". The time is a left-to-right isolate.
 * Port of `apps/mobile/src/ui/formatWhen.ts`; a value that is not an instant is shown as it came.
 */
fun formatWhen(iso: String, lang: Lang): String =
    try {
        val at = Instant.parse(iso).atZone(BRANCH_ZONE)
        val day = DateTimeFormatter.ofPattern("d MMMM", Locale.forLanguageTag(if (lang == Lang.he) "he-IL" else "en-GB")).format(at)
        "$day, $LRI${TIME.format(at)}$PDI"
    } catch (_: java.time.format.DateTimeParseException) {
        iso
    }
