package dev.omni.pilot.branch

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.card
import dev.omni.pilot.api.model.StaffCard
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.media.ExpiryThrottle
import dev.omni.pilot.onboarding.errorRef
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

sealed interface CardState {
    data object Loading : CardState
    data class Ready(val card: StaffCard) : CardState

    /** A hidden or unknown card: not an error. */
    data object NotFound : CardState

    /** [code] is an errorRef (an API error code or a catalog key). */
    data class Failed(val code: String?) : CardState
}

/**
 * One staff member's card for the acting role. The hidden flags the server sends only to the owner and the manager family
 * are read from the card itself (plan 37 ruling 8); nothing here looks at a role. [onMediaExpired] reads again, at most once
 * per 60 s, keeping the card on screen until the new answer arrives.
 */
class CardModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val staffId: String,
    clock: () -> Long,
) {
    private val _state = MutableStateFlow<CardState>(CardState.Loading)
    val state: StateFlow<CardState> = _state.asStateFlow()
    private val throttle = ExpiryThrottle(clock)
    private val reads = AtomicInteger()

    /** Reads the card. From Failed it shows Loading again; a Ready card stays until the answer. */
    suspend fun load() {
        if (_state.value is CardState.Failed) _state.value = CardState.Loading
        read()
    }

    /** A picture or file failed (its link probably expired): read again unless one read already happened in the last minute. */
    suspend fun onMediaExpired() {
        if (throttle.tryAcquire()) read()
    }

    /**
     * The card the server answered to a save: shown at once, and a read still in flight no longer overwrites it.
     */
    fun replace(card: StaffCard) {
        reads.incrementAndGet()
        _state.value = CardState.Ready(card)
    }

    private suspend fun read() {
        val n = reads.incrementAndGet()
        try {
            val card = api.card(acting.branchId, staffId, acting.role)
            if (n == reads.get()) _state.value = CardState.Ready(card)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (n != reads.get()) return
            if (e is ApiProblem && e.code == "NOT_FOUND") {
                _state.value = CardState.NotFound
            } else if (_state.value !is CardState.Ready) {
                _state.value = CardState.Failed(errorRef(e))
            }
        }
    }
}
