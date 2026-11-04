package dev.omni.pilot.branch

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.model.TeamMember
import dev.omni.pilot.api.team
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.media.ExpiryThrottle
import dev.omni.pilot.onboarding.errorRef
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

sealed interface TeamState {
    data object Loading : TeamState
    data class Ready(val rows: List<TeamMember>) : TeamState

    /** [code] is an errorRef (an API error code or a catalog key). */
    data class Failed(val code: String?) : TeamState
}

/**
 * The branch's visible trainers and consultants for the acting role. Picture links live 15 minutes: [onMediaExpired] reads
 * again, at most once per 60 s, and the rows stay on screen until the new answer arrives (or for good when it fails).
 */
class TeamModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    clock: () -> Long,
) {
    private val _state = MutableStateFlow<TeamState>(TeamState.Loading)
    val state: StateFlow<TeamState> = _state.asStateFlow()
    private val throttle = ExpiryThrottle(clock)
    private val reads = AtomicInteger()

    /** Reads the team. From Failed it shows Loading again; Ready rows stay until the answer. */
    suspend fun load() {
        if (_state.value is TeamState.Failed) _state.value = TeamState.Loading
        read()
    }

    /** A picture failed (its link probably expired): read again unless one read already happened in the last minute. */
    suspend fun onMediaExpired() {
        if (throttle.tryAcquire()) read()
    }

    private suspend fun read() {
        val n = reads.incrementAndGet()
        try {
            val rows = api.team(acting.branchId, acting.role)
            if (n == reads.get()) _state.value = TeamState.Ready(rows)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (n == reads.get() && _state.value !is TeamState.Ready) _state.value = TeamState.Failed(errorRef(e))
        }
    }
}
