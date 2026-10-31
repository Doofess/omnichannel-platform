package dev.omni.pilot.members

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiNetworkError
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.model.SeriesBookedFuture
import dev.omni.pilot.api.model.SeriesWriteResult
import dev.omni.pilot.api.model.StandingSeries
import dev.omni.pilot.api.model.StandingSeriesState
import dev.omni.pilot.api.model.StopSeriesBody
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.stopSeries
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex

/**
 * What the stop window holds. [booked] is `keep` or `cancel` (what happens to the sessions already booked); [error] is an
 * errorRef; [result] is the server's answer once the series is stopped. [focusTick] grows each time a press found the
 * reason missing, so the window moves focus to it.
 */
data class StopSeriesState(
    val booked: String = "keep",
    val reason: String = "",
    val reasonError: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val result: SeriesWriteResult? = null,
    val focusTick: Int = 0,
)

private const val VERSION_CONFLICT = "VERSION_CONFLICT"
private const val REASON_CHARS = 500

/**
 * Stopping a standing series (port of `StopSeriesSheet`, D188, D191): booked future sessions stay unless `cancel` is
 * chosen, and a manager gives a reason. The series is read through [series] on every press (the page's list), so after a
 * `VERSION_CONFLICT` and [onConflict] (the page reloads) the next press sends the reloaded version with a new key.
 */
class StopSeriesModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    private val profileId: String,
    private val series: () -> StandingSeries?,
    private val onConflict: suspend () -> Unit = {},
    private val newKey: () -> String = ::newIdempotencyKey,
) {
    private val _state = MutableStateFlow(StopSeriesState())
    val state: StateFlow<StopSeriesState> = _state.asStateFlow()
    private val sending = Mutex()

    private val submission = Submission(scope) { confirm() }

    /** True once the write is done; the window closes from it. */
    val done: StateFlow<Boolean> get() = submission.done

    /** Starts [confirm] on the app scope, so the write is announced even if the window has gone. */
    fun submit() = submission.submit()
    private var key: String = newKey()

    /** Whether the viewer is a manager (who must give a reason). */
    val manager: Boolean get() = acting.role == ActingRole.manager

    /** True once the series is missing or no longer active (someone else stopped it) and this window has no answer to show. */
    val gone: Boolean
        get() {
            if (_state.value.result != null) return false
            val s = series()
            return s == null || s.state != StandingSeriesState.ACTIVE
        }

    fun setBooked(value: String) {
        _state.update { it.copy(booked = value) }
        key = newKey()
    }

    fun setReason(text: String) {
        val next = text.take(REASON_CHARS)
        _state.update { it.copy(reason = next, reasonError = if (next.isNotBlank()) false else it.reasonError) }
        key = newKey()
    }

    /** Stops the series. True once it is done. A manager without a reason sends nothing and gets the red line. */
    suspend fun confirm(): Boolean {
        if (!sending.tryLock()) return false
        try {
            val current = series() ?: return false
            val s = _state.value
            if (s.result != null) return false
            val reason = s.reason.trim()
            if (manager && reason.isEmpty()) {
                _state.update { it.copy(reasonError = true, focusTick = it.focusTick + 1) }
                return false
            }
            _state.update { it.copy(busy = true, error = null) }
            try {
                val body = StopSeriesBody(
                    expected_version = current.version,
                    booked_future = if (s.booked == "cancel") SeriesBookedFuture.cancel else SeriesBookedFuture.keep,
                    reason = reason.ifEmpty { null },
                )
                val result = api.stopSeries(acting.branchId, acting.role, profileId, current.id, body, Mutation(key))
                key = newKey()
                _state.update { it.copy(result = result) }
                Standing.announce(listOfNotNull(current.member_id, current.partner_member_id), current.id, result)
                return true
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiNetworkError) {
                // The server may not have heard: the same key goes again and it answers once.
                _state.update { it.copy(error = errorRef(e)) }
            } catch (e: Exception) {
                key = newKey()
                _state.update { it.copy(error = errorRef(e)) }
                if ((e as? ApiProblem)?.code == VERSION_CONFLICT) onConflict()
            }
            return false
        } finally {
            _state.update { it.copy(busy = false) }
            sending.unlock()
        }
    }
}
