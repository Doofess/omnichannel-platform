package dev.omni.pilot.auth

import dev.omni.pilot.api.ApiNetworkError
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.newIdempotencyKey

/**
 * One idempotency key per user action. [run] reuses the key while the same action (same signature) is retried after
 * an answer that may have been lost (no answer, a 5xx, "still running"), and mints a new one after a success, a
 * decided problem, or a different action. CODE_UNAVAILABLE is the exception to the 5xx rule: the server pins it to
 * the key, so pressing send again must start a new attempt.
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
        } catch (e: ApiNetworkError) {
            reusable = true
            throw e
        } catch (e: ApiProblem) {
            reusable = e.code != "CODE_UNAVAILABLE" && (e.status >= 500 || e.code == "OPERATION_IN_PROGRESS")
            throw e
        }
    }
}
