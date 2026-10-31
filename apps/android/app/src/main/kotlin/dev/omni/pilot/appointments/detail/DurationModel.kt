package dev.omni.pilot.appointments.detail

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiNetworkError
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.changeDuration
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.DurationBody
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.members.Standing
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.Feedback
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex

/**
 * What the length window holds: the [minutes] chosen against the appointment's own ([base]), the [reason] as typed,
 * the overlap step when the server asked, and [done] once the window is over (changed, or no longer possible).
 * [error] is an errorRef.
 */
data class DurationState(
    val minutes: Int,
    val reason: String = "",
    val reasonMissing: Boolean = false,
    val overlap: MoveStep.Overlap? = null,
    val busy: Boolean = false,
    val error: String? = null,
    val done: Boolean = false,
    val base: Int = minutes,
) {
    /** The length differs from the appointment's current one. */
    val changed: Boolean get() = minutes != base
}

private const val VERSION_CONFLICT = "VERSION_CONFLICT"
private const val OVERLAP = "MEMBER_OVERLAP_CONFIRMATION_REQUIRED"
private val SLOT_GONE = setOf("SLOT_GONE", "SLOT_UNAVAILABLE", "OUTSIDE_AVAILABILITY", "PROVIDER_UNAVAILABLE")

/**
 * The length-change window (port of `DurationSheet.tsx`). One change is one intent: its key is made on the first
 * [submit] and reused for a retry after a dropped connection; another length or reason, or any answer from the server,
 * makes a new one. After a VERSION_CONFLICT the appointment is read again ([onConflict]), the input stays and only the
 * next press sends. Submissions run on [scope], which outlives the screen. [onDone] gets the changed appointment, or null
 * when the window closes without a change.
 */
class DurationModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val scope: CoroutineScope,
    private val appt: () -> Appointment,
    private val onConflict: suspend () -> Unit,
    private val newKey: () -> String = ::newIdempotencyKey,
    private val onDone: (Appointment?) -> Unit = {},
) {
    private val _state = MutableStateFlow(appt().duration_minutes.let { DurationState(minutes = it) })
    val state: StateFlow<DurationState> = _state.asStateFlow()

    /** When the appointment starts; the window shows where the new length ends. */
    val startsAt: String get() = appt().starts_at

    private val sending = Mutex()
    private var key: String? = null
    private var overlapToken: String? = null

    fun less() = setMinutes(Standing.clampMinutes(_state.value.minutes - Standing.STEP_MINUTES))

    fun more() = setMinutes(Standing.clampMinutes(_state.value.minutes + Standing.STEP_MINUTES))

    private fun setMinutes(n: Int) {
        if (n == _state.value.minutes) return
        key = null
        _state.update { it.copy(minutes = n) }
    }

    fun setReason(text: String) {
        val next = text.take(REASON_MAX)
        if (next.trim() != _state.value.reason.trim()) key = null
        _state.update { it.copy(reason = next, reasonMissing = if (next.isNotBlank()) false else it.reasonMissing) }
    }

    fun dismissOverlap() {
        overlapToken = null
        _state.update { it.copy(overlap = null) }
    }

    fun submit(): Job = scope.launch { send() }

    /** The member's overlap is accepted: the same change goes again with the server's token and a new key. */
    fun confirmOverlap(): Job = scope.launch {
        val step = _state.value.overlap ?: return@launch
        overlapToken = step.token
        send()
    }

    private suspend fun send() {
        if (!sending.tryLock()) return
        try {
            val s = _state.value
            if (!s.changed || s.done) return
            val reason = s.reason.trim()
            if (reason.isEmpty()) {
                _state.update { it.copy(reasonMissing = true) }
                return
            }
            val current = appt()
            val intent = key ?: newKey().also { key = it }
            val body = DurationBody(
                duration_minutes = s.minutes,
                expected_version = current.version,
                confirmed = true,
                reason = reason,
                overlap_confirmation = overlapToken,
            )
            _state.update { it.copy(busy = true, error = null) }
            try {
                val changed = api.changeDuration(acting.branchId, acting.role, current.id, body, Mutation(intent))
                key = null
                overlapToken = null
                _state.update { it.copy(done = true, overlap = null) }
                onDone(changed)
                Feedback.show(K.FEEDBACK_DURATION)
                AppointmentChanges.changed(current.id)
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiNetworkError) {
                // The server may not have heard: the same key goes again and it answers once.
                _state.update { it.copy(error = errorRef(e)) }
            } catch (e: Exception) {
                key = null
                answered(e)
            }
        } finally {
            _state.update { it.copy(busy = false) }
            sending.unlock()
        }
    }

    private suspend fun answered(e: Exception) {
        val problem = e as? ApiProblem
        val code = problem?.code
        when {
            code == VERSION_CONFLICT -> {
                overlapToken = null
                _state.update { it.copy(error = errorRef(e), overlap = null) }
                onConflict()
                // The input stays; what it is measured against is the length the server has now.
                _state.update { it.copy(base = appt().duration_minutes) }
                if (DetailAction.Duration !in appt().detailActions(acting.role)) close()
            }
            code in SLOT_GONE -> {
                overlapToken = null
                _state.update { it.copy(error = errorRef(e), overlap = null) }
            }
            code == OVERLAP && problem?.overlapConfirmation != null ->
                _state.update { it.copy(overlap = MoveStep.Overlap(problem.conflicts, problem.overlapConfirmation), error = null) }
            code == "NOT_FOUND" -> {
                onConflict()
                close()
            }
            else -> _state.update { it.copy(error = errorRef(e)) }
        }
    }

    private fun close() {
        _state.update { it.copy(done = true, overlap = null) }
        onDone(null)
    }

    companion object {
        /** The longest reason the server takes. */
        const val REASON_MAX = 500
    }
}
