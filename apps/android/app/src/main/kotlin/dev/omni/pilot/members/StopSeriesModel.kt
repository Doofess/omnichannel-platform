package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.model.SeriesBookedFuture
import dev.omni.pilot.api.model.SeriesWriteResult
import dev.omni.pilot.api.model.StandingSeries
import dev.omni.pilot.api.model.StandingSeriesState
import dev.omni.pilot.api.model.StopSeriesBody
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.stopSeries
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.ui.ConfirmedWrite
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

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

private const val REASON_CHARS = 500

/** What one send holds: the series as it was at the press (its version goes with the request) and the request. */
private class StopWrite(val series: StandingSeries, val request: StopSeriesBody)

/**
 * Stopping a standing series (port of `StopSeriesSheet`, D188, D191): booked future sessions stay unless `cancel` is
 * chosen, and a manager gives a reason. The series is read through [series] on every press (the page's list), so after a
 * `VERSION_CONFLICT` and [onConflict] (the page reloads; true: fresh data arrived) the next press sends the reloaded version
 * with a new key; until a reload succeeded a press only tries it again ([ConfirmedWrite]).
 */
class StopSeriesModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    private val profileId: String,
    private val series: () -> StandingSeries?,
    private val onConflict: suspend () -> Boolean = { true },
    newKey: () -> String = ::newIdempotencyKey,
) {
    private val _state = MutableStateFlow(StopSeriesState())
    val state: StateFlow<StopSeriesState> = _state.asStateFlow()

    private val write = ConfirmedWrite(
        scope,
        prepare = ::prepare,
        send = { w, key ->
            val result = api.stopSeries(acting.branchId, acting.role, profileId, w.series.id, w.request, Mutation(key))
            _state.update { it.copy(result = result) }
        },
        onSuccess = { w ->
            _state.value.result?.let { Standing.announce(listOfNotNull(w.series.member_id, w.series.partner_member_id), w.series.id, it) }
        },
        onError = { e -> _state.update { it.copy(error = errorRef(e)) } },
        reload = onConflict,
        onBusy = { busy -> _state.update { if (busy) it.copy(busy = true, error = null) else it.copy(busy = false) } },
        newKey = newKey,
    )

    /** True once the write is done; the window closes from it. */
    val done: StateFlow<Boolean> get() = write.done

    /** Checks the input and starts the write on the app scope, so it is announced even if the window has gone. */
    fun submit() = write.submit()

    /** Whether the viewer holds `availability.manage_any` (who must give a reason). */
    val needsManagerReason: Boolean get() = acting.staff.managesAvailability

    /**
     * Whether this press needs a reason: `availability.manage_any` always; and any role without `credits.cancel_no_charge` that cancels the
     * booked sessions, because each one files a no-charge request the API wants a reason for (D311).
     */
    private fun needsReason(booked: String): Boolean = needsManagerReason || (booked == "cancel" && !acting.noChargeCancel)

    /** True once the series is missing or no longer active (someone else stopped it) and this window has no answer to show. */
    val gone: Boolean
        get() {
            if (_state.value.result != null) return false
            val s = series()
            return s == null || s.state != StandingSeriesState.ACTIVE
        }

    fun setBooked(value: String) {
        _state.update { it.copy(booked = value) }
        write.inputsChanged()
    }

    fun setReason(text: String) {
        val next = text.take(REASON_CHARS)
        _state.update { it.copy(reason = next, reasonError = if (next.isNotBlank()) false else it.reasonError) }
        write.inputsChanged()
    }

    /** Stops the series. True once it is done. A manager without a reason sends nothing and gets the red line. */
    suspend fun confirm(): Boolean = write.confirm()

    /** The write to send, or null when the series is gone, it was stopped here or a needed reason is missing. */
    private fun prepare(): StopWrite? {
        val current = series() ?: return null
        val s = _state.value
        if (s.result != null) return null
        val reason = s.reason.trim()
        if (needsReason(s.booked) && reason.isEmpty()) {
            _state.update { it.copy(reasonError = true, focusTick = it.focusTick + 1) }
            return null
        }
        val body = StopSeriesBody(
            expected_version = current.version,
            booked_future = if (s.booked == "cancel") SeriesBookedFuture.cancel else SeriesBookedFuture.keep,
            reason = reason.ifEmpty { null },
        )
        return StopWrite(current, body)
    }
}
