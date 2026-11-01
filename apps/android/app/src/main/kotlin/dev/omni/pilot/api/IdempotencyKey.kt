package dev.omni.pilot.api

import java.security.SecureRandom

private val random = SecureRandom()

/** 32 lowercase hex characters from 16 random bytes: one per user action; a retry of the same action reuses it. */
fun newIdempotencyKey(): String {
    val bytes = ByteArray(16).also { random.nextBytes(it) }
    return buildString(32) { for (b in bytes) append(HEX[(b.toInt() shr 4) and 0xf]).append(HEX[b.toInt() and 0xf]) }
}

private const val HEX = "0123456789abcdef"
