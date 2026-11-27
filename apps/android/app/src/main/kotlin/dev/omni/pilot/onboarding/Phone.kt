package dev.omni.pilot.onboarding

import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.ui.phoneChars
import dev.omni.pilot.ui.phoneForEditing
import java.time.Instant
import kotlin.math.ceil
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val PHONE_E164 = Regex("^\\+[1-9]\\d{7,14}$")
private val PHONE_READABLE = Regex("^\\+?[0-9]+$")

/**
 * The code points the reader drops, listed one by one because Java's `\s` is ASCII-only: the invisible marks of
 * `apps/api/src/members/search.ts` and the separators (white space, no-break spaces, the Unicode dashes, dot, brackets).
 */
private val PHONE_DROPPED: Set<Int> = setOf(
    0x00AD, 0x061C, 0x200B, 0x200E, 0x200F, 0x202A, 0x202B, 0x202C, 0x202D, 0x202E, 0x2060, 0x2066, 0x2067, 0x2068, 0x2069,
    0xFEFF,
    0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x20, 0x00A0, 0x202F, 0x002D, 0x05BE, 0x2212, 0x2E, 0x28, 0x29,
)

private fun isDroppedPhoneChar(code: Int): Boolean =
    code in PHONE_DROPPED || code in 0x2000..0x200A || code in 0x2010..0x2015

/** The digit count of an Israeli national number by its first digit, or null when no Israeli number starts so. */
private fun nationalLength(first: Char): Int? = when (first) {
    '2', '3', '4', '8', '9' -> 8
    '5', '7' -> 9
    '1' -> 10
    else -> null
}

/** [rest] (after `+972`, `00972`, `972` or a trunk `0`) as `+972...` when it has the length its first digit needs. */
private fun israeliPhone(rest: String): String? {
    val national = rest.removePrefix("0")
    if (national.isEmpty()) return null
    val length = nationalLength(national[0]) ?: return null
    return if (national.length == length) "+972$national" else null
}

/**
 * Reads what a person typed or pasted as an E.164 number, or null (S16). The invisible marks and separators are dropped; Israeli
 * numbers (`05X...`, `+972...`, `972...`, `00972...`) need the length their first digit gives (8, 9 or 10 digits after the trunk `0`);
 * `00` and `+` numbers of other countries must be `+` and 8 to 15 digits. Same cases as `phone.ts` (`phone-read-vectors.json`).
 */
fun normalizePhone(raw: String): String? {
    val compact = StringBuilder()
    var i = 0
    while (i < raw.length) {
        val code = raw.codePointAt(i)
        if (!isDroppedPhoneChar(code)) compact.appendCodePoint(code)
        i += Character.charCount(code)
    }
    val c = compact.toString()
    if (!PHONE_READABLE.matches(c)) return null
    val other = when {
        c.startsWith("+972") -> return israeliPhone(c.substring(4))
        c.startsWith("00972") -> return israeliPhone(c.substring(5))
        c.startsWith("972") -> return israeliPhone(c.substring(3))
        c.startsWith("+") -> c
        c.startsWith("00") -> "+" + c.substring(2)
        c.startsWith("0") -> return israeliPhone(c)
        else -> return null
    }
    return if (PHONE_E164.matches(other)) other else null
}

/**
 * What a phone field means (S16): [normalizePhone] of the text; or, when that reads nothing, the [stored] number when the field
 * still shows the number the form opened on (an old number of an impossible length stays what it was); otherwise null.
 */
fun readPhoneField(text: String, stored: String?): String? =
    normalizePhone(text) ?: stored?.takeIf { phoneChars(text) == phoneChars(phoneForEditing(it)) }

/** Whole seconds until an ISO instant, or [fallback] when it is missing, unreadable, past or implausibly far. */
fun secondsUntil(iso: String?, nowMs: Long, fallback: Int = 60): Int {
    val target = try {
        Instant.parse(iso ?: return fallback).toEpochMilli()
    } catch (_: Exception) {
        return fallback
    }
    val s = ceil((target - nowMs) / 1000.0).toLong()
    return if (s in 1..600) s.toInt() else fallback
}

/** Seconds a rate-limited caller must wait: the server's `retry_after_seconds`, otherwise 60. */
fun retryAfter(e: ApiProblem): Int = e.retryAfterSeconds?.takeIf { it > 0 } ?: 60

/**
 * A whole-second countdown for resend and retry buttons. It is computed from the wall clock ([clock], epoch ms), so
 * it stays right when timers pause while the app is in the background; the ticks only refresh it. [onChange] gets
 * every new value, the first one synchronously from [start].
 */
class Countdown(
    private val scope: CoroutineScope,
    private val clock: () -> Long,
    private val onChange: (Int) -> Unit,
) {
    private var endsAt = 0L
    private var job: Job? = null

    @Volatile
    var remaining: Int = 0
        private set

    val running: Boolean get() = remaining > 0

    private fun set(value: Int) {
        remaining = value
        onChange(value)
    }

    fun start(seconds: Int) {
        job?.cancel()
        job = null
        if (seconds <= 0) {
            endsAt = 0
            set(0)
            return
        }
        endsAt = clock() + seconds * 1000L
        set(seconds)
        job = scope.launch {
            while (true) {
                delay(1000)
                val left = ceil((endsAt - clock()) / 1000.0).toInt().coerceAtLeast(0)
                set(left)
                if (left == 0) break
            }
        }
    }

    fun stop() = start(0)
}
