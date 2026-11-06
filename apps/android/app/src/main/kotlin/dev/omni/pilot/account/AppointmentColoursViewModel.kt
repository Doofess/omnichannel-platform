package dev.omni.pilot.account

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.model.Key
import dev.omni.pilot.api.model.TypeColour
import dev.omni.pilot.api.myColours
import dev.omni.pilot.api.setTypeColour
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.onboarding.errorRef
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** [open] is the type whose colour window is showing; [error] is an errorRef; [loaded] is false until a read has answered. */
data class ColoursState(
    val loaded: Boolean = false,
    val types: List<TypeColour> = emptyList(),
    val open: TypeColour? = null,
    val busy: Boolean = false,
    val error: String? = null,
    /** The last read of the list failed (the list on show, if any, is from an earlier read); Retry reads it again. */
    val readFailed: Boolean = false,
)

/**
 * The viewer's own colour per appointment type (port of `appointmentColours.tsx`). Colours are private to the account:
 * no branch, no acting role, no feedback on success. [scope] outlives the screen, so a pick is not cancelled by leaving.
 */
class AppointmentColoursViewModel(private val api: ApiClient, private val scope: CoroutineScope) {
    private val _state = MutableStateFlow(ColoursState())
    val state: StateFlow<ColoursState> = _state.asStateFlow()
    private val out = Mutex()

    /** Picks sent or queued: [ColoursState.busy] is true until the last one is over, not between two queued ones. */
    private val pending = AtomicInteger()

    suspend fun load() {
        try {
            val types = api.myColours().types
            _state.update { it.copy(loaded = true, types = types, error = null, readFailed = false) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = errorRef(e), readFailed = true) }
        }
    }

    fun open(typeId: String) {
        _state.update { s -> s.copy(open = s.types.firstOrNull { it.appointment_type_id == typeId }) }
    }

    fun close() = _state.update { it.copy(open = null) }

    /** Closes the window and sends the pick ([key] null = the default). A pick while one is out waits for it, then is sent. */
    fun pick(key: Key?): Job? {
        val typeId = _state.value.open?.appointment_type_id
        close()
        if (typeId == null) return null
        pending.incrementAndGet()
        _state.update { it.copy(busy = true) }
        return scope.launch {
            try {
                // A pick while one is out waits its turn, so the last pick is the one the server ends on.
                out.withLock {
                    // The banner of a failed read stays: its Retry is still on screen.
                    _state.update { if (it.readFailed) it else it.copy(error = null) }
                    try {
                        api.setTypeColour(typeId, key)
                        load()
                        AppointmentChanges.changedAll()
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        _state.update { it.copy(error = errorRef(e)) }
                    }
                }
            } finally {
                if (pending.decrementAndGet() == 0) _state.update { it.copy(busy = false) }
            }
        }
    }
}
