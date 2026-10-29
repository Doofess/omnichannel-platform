package dev.omni.pilot.onboarding

import dev.omni.pilot.api.ApiProblem
import java.time.Instant
import kotlin.math.ceil
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val PHONE_E164 = Regex("^\\+[1-9]\\d{7,14}$")
private val SEPARATORS = Regex("[\\s\\-().]")

/**
 * Turns what a person types into E.164, or null. Israeli local numbers (`05X-XXX-XXXX`) become `+9725X…`; a leading
 * `+972` is kept, with a stray trunk `0` after it dropped; any other `+` number is kept as typed.
 */
fun normalizePhone(raw: String): String? {
    val compact = raw.replace(SEPARATORS, "")
    val e164 = when {
        compact.startsWith("+972") -> "+972" + compact.substring(4).removePrefix("0")
        compact.startsWith("+") -> compact
        compact.startsWith("972") -> "+972" + compact.substring(3).removePrefix("0")
        compact.startsWith("0") -> "+972" + compact.substring(1)
        else -> return null
    }
    return if (PHONE_E164.matches(e164)) e164 else null
}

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
