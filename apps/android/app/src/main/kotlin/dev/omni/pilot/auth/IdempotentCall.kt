package dev.omni.pilot.auth

import dev.omni.pilot.api.answerMayBeLost
import dev.omni.pilot.api.newIdempotencyKey

/**
 * One idempotency key per user action. [run] reuses the key while the same action (same signature) is retried after
 * an answer that may have been lost ([answerMayBeLost]: no answer, a 5xx other than CODE_UNAVAILABLE, "still
 * running"), and mints a new one after a success, a decided problem, or a different action.
 */
class IdempotentCall(private val newKey: () -> String = ::newIdempotencyKey) {
    private var signature: String? = null
    private var key: String? = null
    private var reusable = false

    suspend fun <T> run(signature: String, block: suspend (key: String) -> T): T {
        val current = if (reusable && this.signature == signature) key!! else newKey()
        this.signature = signature
        key = current
        reusable = false
        try {
            return block(current)
        } catch (e: Exception) {
            reusable = answerMayBeLost(e)
            throw e
        }
    }
}
