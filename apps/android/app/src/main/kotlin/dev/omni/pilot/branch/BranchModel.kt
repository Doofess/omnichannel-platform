package dev.omni.pilot.branch

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.model.BranchInfo
import dev.omni.pilot.api.publicBranch
import dev.omni.pilot.media.ExpiryThrottle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

sealed interface BranchState {
    data object Loading : BranchState
    data class Ready(val info: BranchInfo) : BranchState
    data object Failed : BranchState
}

/** Only an `https://` address is opened from a button; anything else (or nothing) shows no button. */
fun isHttps(url: String?): Boolean = url != null && url.startsWith("https://", ignoreCase = true)

/**
 * The public branch page's data (the same read before and after sign-in). Picture links live 15 minutes: [onMediaExpired]
 * reads again, at most once per 60 s, and the old page stays on screen until the new answer arrives (or for good when
 * it fails).
 */
class BranchModel(
    private val api: ApiClient,
    private val branchId: String,
    clock: () -> Long,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow<BranchState>(BranchState.Loading)
    val state: StateFlow<BranchState> = _state.asStateFlow()
    private val throttle = ExpiryThrottle(clock)

    private val _saved = MutableStateFlow<BranchInfo?>(null)

    /**
     * The branch as the last save of this device answered it (a [replace]); a plain read never sets it. An editor that stays open
     * under another editor adopts it, so its next Save carries the version that save made (D413).
     */
    val saved: StateFlow<BranchInfo?> = _saved.asStateFlow()

    /** Guards [generation] and the publishing of a read's answer, so the check and the assignment cannot be split by [replace]. */
    private val lock = Any()
    private var generation = 0

    /** Reads the branch. From Failed it shows Loading again; a Ready page stays until the answer. The job ends with the read. */
    fun load(): Job {
        if (_state.value is BranchState.Failed) _state.value = BranchState.Loading
        return read()
    }

    /** A picture failed (its link probably expired): read again unless one read already happened in the last minute. */
    fun onMediaExpired(): Job {
        if (!throttle.tryAcquire()) return scope.launch { }
        return read()
    }

    /**
     * The branch just saved: shown at once. A read that started before it is stale and publishes nothing; the generation is
     * bumped and the page assigned under one lock, and a read checks and assigns under the same lock.
     */
    fun replace(info: BranchInfo) {
        synchronized(lock) {
            generation++
            _state.value = BranchState.Ready(info)
            _saved.value = info
        }
    }

    private fun read(): Job {
        val n = synchronized(lock) { ++generation }
        return scope.launch {
            try {
                val info = api.publicBranch(branchId)
                synchronized(lock) { if (n == generation) _state.value = BranchState.Ready(info) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                synchronized(lock) { if (n == generation && _state.value !is BranchState.Ready) _state.value = BranchState.Failed }
            }
        }
    }
}
