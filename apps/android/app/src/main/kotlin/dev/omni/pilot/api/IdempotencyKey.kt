package dev.omni.pilot.api

import java.security.SecureRandom

private val random = SecureRandom()

/** 32 lowercase hex characters from 16 random bytes: one per user action; a retry of the same action reuses it. */
fun newIdempotencyKey(): String {
    val bytes = ByteArray(16).also { random.nextBytes(it) }
    return buildString(32) { for (b in bytes) append(HEX[(b.toInt() shr 4) and 0xf]).append(HEX[b.toInt() and 0xf]) }
}

/**
 * True when the server may have done the work without the client hearing the answer: no answer at all, a 5xx, or
 * OPERATION_IN_PROGRESS. The server leaves those unpinned and answers a finished write again under the same key, so the
 * same action goes again with that key. CODE_UNAVAILABLE is the exception: a code send with an unknown outcome must not
 * repeat under the same key, so pressing send again starts a new attempt.
 */
fun answerMayBeLost(e: Throwable): Boolean = when (e) {
    is ApiNetworkError -> true
    is ApiProblem -> e.code != "CODE_UNAVAILABLE" && (e.status >= 500 || e.code == "OPERATION_IN_PROGRESS")
    else -> false
}

private const val HEX = "0123456789abcdef"
