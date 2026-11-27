package dev.omni.pilot.requests

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.creditRequest
import dev.omni.pilot.api.model.CreditRequest
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.onboarding.errorRef
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Every successful request decision announces the request id here. The Activity list and its count read again on it. Same shape as
 * `MemberChanges`: [events] has no replay, so a screen that is not composed hears nothing and reads [version] on its return.
 */
object RequestChanges {
    private val _events = MutableSharedFlow<String>(extraBufferCapacity = 64, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    val events: SharedFlow<String> = _events.asSharedFlow()

    /** How many collectors listen to [events] (a test waits for one before it announces a change). */
    internal val subscribers: StateFlow<Int> get() = _events.subscriptionCount

    private val _version = MutableStateFlow(0L)

    /** Grows by one per [changed] call. */
    val version: StateFlow<Long> = _version.asStateFlow()

    fun changed(requestId: String) {
        // The count first: whoever reacts to an event reads a version that already includes the write.
        _version.update { it + 1 }
        _events.tryEmit(requestId)
    }
}

sealed interface RequestDetailState {
    data object Loading : RequestDetailState

    /** Not in this branch, or hidden from the acting role: the same answer for both. */
    data object Gone : RequestDetailState

    /** [error] is an errorRef. */
    data class Failed(val error: String) : RequestDetailState

    data class Loaded(val request: CreditRequest) : RequestDetailState
}

/** One request opened from its Activity row or its notice (D327), read by id so it shows whatever state it is in. */
class RequestDetailModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val id: String,
) {
    private val _state = MutableStateFlow<RequestDetailState>(RequestDetailState.Loading)
    val state: StateFlow<RequestDetailState> = _state.asStateFlow()

    private val mutex = Mutex()

    val powers get() = acting.powers
    val staffId: String? get() = acting.staffId
    val role get() = acting.role

    /** The row as last read, when there is one. */
    fun current(): CreditRequest? = (_state.value as? RequestDetailState.Loaded)?.request

    suspend fun load() {
        reload()
    }

    /** True when the row arrived. A failed read after a row was shown keeps the row. */
    internal suspend fun reload(): Boolean = mutex.withLock {
        try {
            _state.value = RequestDetailState.Loaded(api.creditRequest(acting.branchId, acting.role, id))
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: ApiProblem) {
            if (e.code == "NOT_FOUND") _state.value = RequestDetailState.Gone
            else if (_state.value !is RequestDetailState.Loaded) _state.value = RequestDetailState.Failed(errorRef(e))
            false
        } catch (e: Exception) {
            if (_state.value !is RequestDetailState.Loaded) _state.value = RequestDetailState.Failed(errorRef(e))
            false
        }
    }

    /** The decision window for this request in [mode]. */
    fun decide(mode: DecideMode, scope: CoroutineScope, today: java.time.LocalDate = JerusalemTime.today()): DecideModel =
        DecideModel(api, acting, scope, mode, ::current, { reload() }, today = today)
}
