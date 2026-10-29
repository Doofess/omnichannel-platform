package dev.omni.pilot.appointments

import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow

/**
 * Every successful appointment write announces the appointment id here. The lists, the calendar, the detail and Home
 * refresh on it, so no screen has to know who else shows the appointment.
 */
object AppointmentChanges {
    private val _events = MutableSharedFlow<String>(extraBufferCapacity = 64, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    val events: SharedFlow<String> = _events.asSharedFlow()

    fun changed(appointmentId: String) {
        _events.tryEmit(appointmentId)
    }
}
