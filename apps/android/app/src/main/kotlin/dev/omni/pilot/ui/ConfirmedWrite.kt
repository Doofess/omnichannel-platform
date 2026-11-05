package dev.omni.pilot.ui

import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.answerMayBeLost
import dev.omni.pilot.api.newIdempotencyKey
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/** Handed to `onError` when a blocked window tried to read the page again and could not; the text is the generic one. */
class PageNotReloaded : Exception("the page was not read again")

/**
 * The one confirm-and-send step every member-page window shares (issue #42): a window sends one intent, with one
 * idempotency key, however many times the press repeats. A window supplies only what is its own:
 *
 * - [prepare] checks the input on the pressing thread and returns the body to send, or null when something is missing (it
 *   shows its own red lines). It is not called while a write is out or when a held body is waiting for its retry.
 * - [allowHeld] is asked before a held body is resent; false sends nothing (the window shows what it needs, e.g. its own
 *   confirmation, and keeps the body and its key for the press that follows).
 * - [send] makes the request with the idempotency key and throws what the client throws.
 * - [onSuccess] gets the body that was sent (the held one on a retry): announce it, show the note.
 * - [onError] gets every failure that is not a success: a refusal, a dropped connection, a 5xx, a `VERSION_CONFLICT`,
 *   and [PageNotReloaded]. The window shows `errorRef(e)`.
 * - [reload] reads the page again and returns true only when fresh data arrived. It runs after a `VERSION_CONFLICT`, and
 *   again on a press while the write is still blocked.
 * - [onBusy] mirrors [busy] into a window's own state: true is called before the press returns, false after the outcome was
 *   handled and before [busy] drops.
 *
 * The rules, tested in `ConfirmedWriteTest`:
 * - A press claims [busy] with a compare-and-set before anything starts, so a second press in the same frame finds it taken
 *   and does nothing. The key and the body are taken together in that same step, before the coroutine launches.
 * - After an answer that may be lost (`answerMayBeLost`: a dropped connection, a 5xx other than `CODE_UNAVAILABLE`,
 *   `OPERATION_IN_PROGRESS`) the next press resends that same body with that same key, whatever it would build now; the
 *   server leaves those unpinned and answers a write that finished again under the key. [inputsChanged] makes a new
 *   intent; a decided answer from the server (success, a refusal, a conflict) does too.
 * - After a conflict the write is blocked until [reload] returns true. A press while blocked sends nothing; it reads the page
 *   again and, if that fails, reports [PageNotReloaded].
 * - Every piece of mutable state is a compare-and-set `StateFlow` or an atomic, because the write runs on [scope] (the app
 *   scope, `Dispatchers.Default`) while edits arrive on main. The handlers must not throw.
 */
class ConfirmedWrite<B : Any>(
    private val scope: CoroutineScope,
    private val prepare: () -> B?,
    private val send: suspend (body: B, key: String) -> Unit,
    private val onSuccess: suspend (body: B) -> Unit = {},
    private val onError: suspend (error: Exception) -> Unit = {},
    private val reload: suspend () -> Boolean = { true },
    private val onBusy: (Boolean) -> Unit = {},
    private val newKey: () -> String = ::newIdempotencyKey,
    private val allowHeld: (body: B) -> Boolean = { true },
) {
    /** [body] is held only after an answer that may be lost; [key] belongs to it. */
    private class Intent<B>(val key: String, val body: B?)

    /** What one press does: send [body] (null: only read the page again) under [start]'s key. */
    private class Press<B>(val start: Intent<B>, val body: B?)

    private val _busy = MutableStateFlow(false)
    val busy: StateFlow<Boolean> = _busy.asStateFlow()
    private val _done = MutableStateFlow(false)

    /**
     * True once a write sent through [submit] was done; the window closes from it. It rises before [busy] drops and stays
     * up: a press in the frame between the answer and the window closing finds the write finished and sends nothing.
     */
    val done: StateFlow<Boolean> = _done.asStateFlow()
    private val blocked = AtomicBoolean(false)
    private val intent = AtomicReference(Intent<B>(newKey(), null))

    /** The inputs changed: what the next press sends is a new intent, with a new key. */
    fun inputsChanged() = intent.set(Intent(newKey(), null))

    /** Starts a press on [scope] and returns at once; [done] turns true when the write succeeds. */
    fun submit() {
        val press = begin() ?: return
        scope.launch { execute(press, markDone = true) }
    }

    /** As [submit], but waits for the outcome (after the handlers ran) and leaves [done] alone. True once it is written. */
    suspend fun confirm(): Boolean {
        val press = begin() ?: return false
        return execute(press, markDone = false)
    }

    private fun begin(): Press<B>? {
        if (_busy.value || _done.value) return null
        val start = intent.get()
        val held = if (blocked.get()) null else start.body
        if (held != null && !allowHeld(held)) return null
        val body = if (blocked.get()) null else held ?: prepare() ?: return null
        if (!_busy.compareAndSet(false, true)) return null
        onBusy(true)
        return Press(start, body)
    }

    private suspend fun execute(press: Press<B>, markDone: Boolean): Boolean {
        try {
            val body = press.body
            if (body == null) {
                reloadAfterConflict(report = true)
                return false
            }
            val start = press.start
            try {
                send(body, start.key)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (answerMayBeLost(e)) {
                    // The answer may be lost (no answer, a 5xx, still running): this body and key go again and the
                    // server answers once, a write that finished included. An edit since wins.
                    intent.compareAndSet(start, Intent(start.key, body))
                    onError(e)
                    return false
                }
                intent.compareAndSet(start, Intent(newKey(), null))
                if (e is ApiProblem && e.code == VERSION_CONFLICT) blocked.set(true)
                onError(e)
                if (blocked.get()) reloadAfterConflict()
                return false
            }
            intent.compareAndSet(start, Intent(newKey(), null))
            onSuccess(body)
            if (markDone) _done.value = true
            return true
        } finally {
            onBusy(false)
            _busy.value = false
        }
    }

    /**
     * Reads the page again; fresh data lifts the block, anything else leaves it. A press that found the write blocked says
     * so with [PageNotReloaded] when the read fails (right after a conflict the conflict's own text is already showing).
     */
    private suspend fun reloadAfterConflict(report: Boolean = false) {
        val fresh = try {
            reload()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            false
        }
        if (fresh) blocked.set(false) else if (report) onError(PageNotReloaded())
    }

    private companion object {
        const val VERSION_CONFLICT = "VERSION_CONFLICT"
    }
}
