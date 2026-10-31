package dev.omni.pilot.account

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.model.Key
import dev.omni.pilot.api.model.TypeColour
import dev.omni.pilot.api.myColours
import dev.omni.pilot.api.setTypeColour
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.onboarding.errorRef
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
)

/**
 * The viewer's own colour per appointment type (port of `appointmentColours.tsx`). Colours are private to the account:
 * no branch, no acting role, no feedback on success. [scope] outlives the screen, so a pick is not cancelled by leaving.
 */
class AppointmentColoursViewModel(private val api: ApiClient, private val scope: CoroutineScope) {
    private val _state = MutableStateFlow(ColoursState())
    val state: StateFlow<ColoursState> = _state.asStateFlow()
    private val out = Mutex()

    suspend fun load() {
        try {
            val types = api.myColours().types
            _state.update { it.copy(loaded = true, types = types, error = null) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = errorRef(e)) }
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
        return scope.launch {
            // A pick while one is out waits its turn, so the last pick is the one the server ends on.
            out.withLock {
                _state.update { it.copy(busy = true, error = null) }
                try {
                    api.setTypeColour(typeId, key)
                    load()
                    AppointmentChanges.changedAll()
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    _state.update { it.copy(error = errorRef(e)) }
                } finally {
                    _state.update { it.copy(busy = false) }
                }
            }
        }
    }
}
