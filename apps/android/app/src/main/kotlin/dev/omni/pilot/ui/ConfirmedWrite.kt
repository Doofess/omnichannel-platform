package dev.omni.pilot.ui

import dev.omni.pilot.api.ApiNetworkError
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.newIdempotencyKey
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/** What one confirmed write came to. The outcome type the windows map onto their own state. */
sealed interface WriteOutcome {
    /** The server wrote it. */
    data object Success : WriteOutcome

    /** The server refused with `VERSION_CONFLICT`; the write stays blocked until [ConfirmedWrite.reloaded]. */
    data class Conflict(val error: ApiProblem) : WriteOutcome

    /** Any other failure, a dropped connection ([ApiNetworkError]) included. */
    data class Failed(val error: Exception) : WriteOutcome
}

/**
 * The one confirm-and-send step every member-page window shares (issue #42): a window sends one intent, with one
 * idempotency key, however many times the press repeats.
 *
 * - [submit] and [run] claim [busy] with a compare-and-set before anything else, so a second press in the same frame, before
 *   the first coroutine has even started, finds it taken and sends nothing.
 * - The key and the body are one immutable intent. After a dropped connection the next press resends that same body with
 *   that same key, whatever body it is handed (so an `expected_member_version` read again is not mixed with the old key).
 *   [inputsChanged] makes a new intent; an answer from the server (success, a refusal, a conflict) does too.
 * - After `VERSION_CONFLICT` the write is blocked until the window calls [reloaded] when it has read the page again, so a
 *   failed reload cannot send the stale version.
 * - Every piece of mutable state is a compare-and-set `StateFlow` or an atomic, because the write runs on the app scope
 *   (`Dispatchers.Default`) while edits arrive on main.
 *
 * [send] makes the request and throws what the client throws. [onOutcome] gets the body that was sent (the held one on a
 * retry) and its [WriteOutcome], while [busy] is still up, so a reload it starts is covered too. [onBusy] mirrors [busy]
 * into a window's own state: true is called before [submit] returns, false after the outcome was handled.
 */
class ConfirmedWrite<B : Any>(
    private val scope: CoroutineScope,
    private val send: suspend (body: B, key: String) -> Unit,
    private val newKey: () -> String = ::newIdempotencyKey,
    private val onBusy: (Boolean) -> Unit = {},
    private val onOutcome: suspend (body: B, outcome: WriteOutcome) -> Unit = { _, _ -> },
) {
    /** [body] is held only after a dropped connection; [key] belongs to it. */
    private class Intent<B>(val key: String, val body: B?)

    private val _busy = MutableStateFlow(false)
    val busy: StateFlow<Boolean> = _busy.asStateFlow()
    private val _done = MutableStateFlow(false)

    /** True once a write sent through [submit] was done; the window closes from it. */
    val done: StateFlow<Boolean> = _done.asStateFlow()
    private val blocked = AtomicBoolean(false)
    private val intent = AtomicReference(Intent<B>(newKey(), null))

    /** Whether a press can send now: nothing is out and no conflict is waiting for its reload. */
    val ready: Boolean get() = !_busy.value && !blocked.get()

    /** The inputs changed: what the next press sends is a new intent, with a new key. */
    fun inputsChanged() = intent.set(Intent(newKey(), null))

    /** The page was read again after a `VERSION_CONFLICT`: the next press may send. */
    fun reloaded() = blocked.set(false)

    private fun claim(): Boolean {
        if (blocked.get() || !_busy.compareAndSet(false, true)) return false
        onBusy(true)
        return true
    }

    /**
     * Sends [body] on [scope] and returns at once. False, and nothing happens, while a write is out or a conflict waits
     * for [reloaded]. [done] turns true when it succeeds.
     */
    fun submit(body: B): Boolean {
        if (!claim()) return false
        scope.launch { if (execute(body) is WriteOutcome.Success) _done.value = true }
        return true
    }

    /** As [submit], but waits for the outcome (after [onOutcome] ran); null when nothing was sent. [done] stays as it was. */
    suspend fun run(body: B): WriteOutcome? = if (claim()) execute(body) else null

    /**
     * Runs the window's [reload] after a [WriteOutcome.Conflict]; one that returns normally lifts the block ([reloaded]), one
     * that throws leaves it, so the stale body is not sent again. Call it from [onOutcome], where busy still covers it.
     */
    suspend fun reloadAfterConflict(reload: suspend () -> Unit) {
        try {
            reload()
            reloaded()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // Still blocked: the conflict text stays on the window.
        }
    }

    private suspend fun execute(offered: B): WriteOutcome {
        val start = intent.get()
        val body = start.body ?: offered
        try {
            val outcome = try {
                send(body, start.key)
                renew(start)
                WriteOutcome.Success
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiNetworkError) {
                // The server may not have heard: this body and key go again and it answers once. An edit since wins.
                intent.compareAndSet(start, Intent(start.key, body))
                WriteOutcome.Failed(e)
            } catch (e: Exception) {
                renew(start)
                if (e is ApiProblem && e.code == VERSION_CONFLICT) {
                    blocked.set(true)
                    WriteOutcome.Conflict(e)
                } else {
                    WriteOutcome.Failed(e)
                }
            }
            onOutcome(body, outcome)
            return outcome
        } finally {
            _busy.value = false
            onBusy(false)
        }
    }

    private fun renew(start: Intent<B>) {
        intent.compareAndSet(start, Intent(newKey(), null))
    }

    private companion object {
        const val VERSION_CONFLICT = "VERSION_CONFLICT"
    }
}
