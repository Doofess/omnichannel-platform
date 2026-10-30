package dev.omni.pilot.members

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * Runs a window's write on [scope], the app's, not the window's: a write the server may already have committed must still
 * be announced (`MemberChanges`, `AppointmentChanges`) and keep its idempotency key after the window or the page has left
 * the composition. [write] answers true once the server has written it; [done] then turns true and the window closes from
 * it. A second [submit] while one is out does nothing, because [write] holds its own lock.
 */
class Submission(private val scope: CoroutineScope, private val write: suspend () -> Boolean) {
    private val _done = MutableStateFlow(false)
    val done: StateFlow<Boolean> = _done.asStateFlow()

    fun submit() {
        scope.launch { if (write()) _done.value = true }
    }
}
