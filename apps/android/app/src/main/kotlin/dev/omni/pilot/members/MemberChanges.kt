package dev.omni.pilot.members

import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * Every successful member write announces the member ids it touched here (both partners where the server changes both).
 * The members list and the member page refresh on it. Same shape as `AppointmentChanges`: [events] has no replay, so a
 * screen that is not composed hears nothing and reads [version] on its return.
 */
object MemberChanges {
    private val _events = MutableSharedFlow<String>(extraBufferCapacity = 64, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    val events: SharedFlow<String> = _events.asSharedFlow()

    /** How many collectors listen to [events] (a test waits for one before it announces a change). */
    internal val subscribers: StateFlow<Int> get() = _events.subscriptionCount

    private val _version = MutableStateFlow(0L)

    /** Grows by one per [changed] call. */
    val version: StateFlow<Long> = _version.asStateFlow()

    fun changed(vararg memberIds: String) {
        // The count first: whoever reacts to an event reads a version that already includes the write.
        _version.update { it + 1 }
        for (id in memberIds) _events.tryEmit(id)
    }
}
