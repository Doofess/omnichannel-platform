package dev.omni.pilot.appointments.detail

import dev.omni.pilot.api.ApiClient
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
import dev.omni.pilot.ui.ConfirmedWrite
import dev.omni.pilot.ui.Feedback
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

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
 * The length-change window (port of `DurationSheet.tsx`) on the shared [ConfirmedWrite] (issue #42): one change is one
 * intent, with one idempotency key. A dropped connection sends the same body with the same key again; another length or
 * reason, or any answer from the server, makes a new intent. After a VERSION_CONFLICT the appointment is read again
 * ([onConflict], true when it was), the input stays and nothing is sent until that read worked. Submissions run on [scope],
 * which outlives the screen. [onDone] gets the changed appointment, or null when the window closes without a change.
 */
class DurationModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    private val appt: () -> Appointment,
    private val onConflict: suspend () -> Boolean,
    newKey: () -> String = ::newIdempotencyKey,
    private val onDone: (Appointment?) -> Unit = {},
) {
    private val _state = MutableStateFlow(appt().duration_minutes.let { DurationState(minutes = it) })
    val state: StateFlow<DurationState> = _state.asStateFlow()

    /** When the appointment starts; the window shows where the new length ends. */
    val startsAt: String get() = appt().starts_at

    /** What one press sends: the appointment it was built against, the body, and (once sent) the answer. */
    private class Change(val id: String, val body: DurationBody) {
        @Volatile var changed: Appointment? = null
    }

    private val write = ConfirmedWrite(
        scope,
        prepare = ::prepare,
        send = { c, key -> c.changed = api.changeDuration(acting.branchId, acting.role, c.id, c.body, Mutation(key)) },
        onSuccess = { c ->
            _state.update { it.copy(done = true, overlap = null) }
            onDone(c.changed)
            Feedback.show(K.FEEDBACK_DURATION)
            AppointmentChanges.changed(c.id)
        },
        onError = ::answered,
        reload = ::readAgain,
        onBusy = { busy -> _state.update { if (busy) it.copy(busy = true, error = null) else it.copy(busy = false) } },
        newKey = newKey,
    )

    fun less() = setMinutes(Standing.clampMinutes(_state.value.minutes - Standing.STEP_MINUTES))

    fun more() = setMinutes(Standing.clampMinutes(_state.value.minutes + Standing.STEP_MINUTES))

    private fun setMinutes(n: Int) {
        // The window disables the steps while a write is out; the model holds to it as well, and once the window is over.
        val s = _state.value
        if (s.busy || s.done || n == s.minutes) return
        _state.update { it.copy(minutes = n) }
        write.inputsChanged()
    }

    fun setReason(text: String) {
        val next = text.take(REASON_MAX)
        val changed = next.trim() != _state.value.reason.trim()
        _state.update { it.copy(reason = next, reasonMissing = if (next.isNotBlank()) false else it.reasonMissing) }
        if (changed) write.inputsChanged()
    }

    fun dismissOverlap() {
        _state.update { it.copy(overlap = null) }
        write.inputsChanged()
    }

    /** Checks the input and starts the write on [scope]; the window is busy when this returns. */
    fun submit() = write.submit()

    /** The member's overlap is accepted: the same change goes again with the server's token and a new key. */
    fun confirmOverlap() {
        if (_state.value.overlap != null) write.submit()
    }

    /** The change to send, or null when nothing changed, the window is over or the reason is missing. */
    private fun prepare(): Change? {
        val s = _state.value
        if (!s.changed || s.done) return null
        val reason = s.reason.trim()
        if (reason.isEmpty()) {
            _state.update { it.copy(reasonMissing = true) }
            return null
        }
        val current = appt()
        return Change(
            current.id,
            DurationBody(
                duration_minutes = s.minutes,
                expected_version = current.version,
                confirmed = true,
                reason = reason,
                overlap_confirmation = s.overlap?.token,
            ),
        )
    }

    /** Reads the appointment again after a conflict; true when it was read. The input stays, measured against the new length. */
    private suspend fun readAgain(): Boolean {
        val fresh = onConflict()
        if (fresh) {
            _state.update { it.copy(base = appt().duration_minutes) }
            if (DetailAction.Duration !in appt().detailActions(acting.role, acting.staff)) close()
        }
        return fresh
    }

    private suspend fun answered(e: Exception) {
        val problem = e as? ApiProblem
        val code = problem?.code
        when {
            code == VERSION_CONFLICT || code in SLOT_GONE -> _state.update { it.copy(error = errorRef(e), overlap = null) }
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
