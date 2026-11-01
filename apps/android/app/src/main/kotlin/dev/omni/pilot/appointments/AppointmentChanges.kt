package dev.omni.pilot.appointments

import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * Every successful appointment write announces the appointment id here. The lists, the calendar, the detail and Home
 * refresh on it, so no screen has to know who else shows the appointment.
 *
 * [events] has no replay: a screen that is not composed (the calendar, while Booking, Detail or Move is on top) hears
 * nothing. [version] counts the writes, so such a screen can tell on its return that something changed meanwhile.
 */
object AppointmentChanges {
    private val _events = MutableSharedFlow<String>(extraBufferCapacity = 64, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    val events: SharedFlow<String> = _events.asSharedFlow()

    private val _version = MutableStateFlow(0L)

    /** Grows by one with every announced write. */
    val version: StateFlow<Long> = _version.asStateFlow()

    /** Announced when a change touches appointments no id names (a colour setting): every open detail reads again. */
    const val ALL = "*"

    fun changedAll() = changed(ALL)

    fun changed(appointmentId: String) {
        // The count first: whoever reacts to the event reads a version that already includes the write.
        _version.update { it + 1 }
        _events.tryEmit(appointmentId)
    }
}
