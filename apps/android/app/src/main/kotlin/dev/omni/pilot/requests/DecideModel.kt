package dev.omni.pilot.requests

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.approveCreditRequest
import dev.omni.pilot.api.model.ApproveCreditRequestBody
import dev.omni.pilot.api.model.CreditRequest
import dev.omni.pilot.api.model.CreditRequestKind
import dev.omni.pilot.api.model.CreditRequestState
import dev.omni.pilot.api.model.RejectCreditRequestBody
import dev.omni.pilot.api.model.WithdrawCreditRequestBody
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.rejectCreditRequest
import dev.omni.pilot.api.withdrawCreditRequest
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.members.PackageRules
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.ConfirmedWrite
import dev.omni.pilot.ui.Feedback
import java.time.LocalDate
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

enum class DecideMode { Approve, Reject, Withdraw }

/**
 * What the decision window holds. [expiresOn] is the chosen date (used only while [noExpiry] is off); [expiryError] says it
 * is in the past; [error] is an errorRef; [closed] says the request is no longer open and Confirm stays off.
 */
data class DecideState(
    val note: String = "",
    val noExpiry: Boolean = true,
    val expiresOn: LocalDate? = null,
    val expiryError: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val closed: Boolean = false,
)

private const val NOTE_CHARS = 500
private const val REQUEST_CLOSED = "REQUEST_CLOSED"

/** What one send holds: the request id and the body for the mode, with the version as last read at the press. */
private sealed interface DecideWrite {
    val id: String

    class Approve(override val id: String, val body: ApproveCreditRequestBody) : DecideWrite
    class Reject(override val id: String, val body: RejectCreditRequestBody) : DecideWrite
    class Withdraw(override val id: String, val body: WithdrawCreditRequestBody) : DecideWrite
}

/**
 * The window that approves, rejects or withdraws a request (port of the desktop `DecideDialog`, D278, D327). Approve and
 * reject take an optional note; approving a free workout also takes an optional expiry ("no expiry" by default, never before
 * [today]). The version sent is the row's as last read through [request], so after a `VERSION_CONFLICT` and [onStale] (the
 * lists are read again; true: fresh data arrived) the next press sends the new one under a new key ([ConfirmedWrite]).
 * `REQUEST_CLOSED`, and a row that is no longer open after a reload, close the window: Confirm sends nothing.
 */
class DecideModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    val mode: DecideMode,
    private val request: () -> CreditRequest?,
    private val onStale: suspend () -> Boolean,
    newKey: () -> String = ::newIdempotencyKey,
    val today: LocalDate = JerusalemTime.today(),
) {
    private val _state = MutableStateFlow(DecideState())
    val state: StateFlow<DecideState> = _state.asStateFlow()

    private val write = ConfirmedWrite(
        scope,
        prepare = ::prepare,
        send = { w, key ->
            val m = Mutation(key)
            when (w) {
                is DecideWrite.Approve -> api.approveCreditRequest(acting.branchId, acting.role, w.id, w.body, m)
                is DecideWrite.Reject -> api.rejectCreditRequest(acting.branchId, acting.role, w.id, w.body, m)
                is DecideWrite.Withdraw -> api.withdrawCreditRequest(acting.branchId, acting.role, w.id, w.body, m)
            }
        },
        onSuccess = { w ->
            RequestChanges.changed(w.id)
            Feedback.show(
                when (mode) {
                    DecideMode.Approve -> K.FEEDBACK_REQUEST_APPROVED
                    DecideMode.Reject -> K.FEEDBACK_REQUEST_REJECTED
                    DecideMode.Withdraw -> K.FEEDBACK_REQUEST_WITHDRAWN
                },
            )
        },
        onError = ::failed,
        reload = ::reloaded,
        onBusy = { busy -> _state.update { if (busy) it.copy(busy = true, error = null) else it.copy(busy = false) } },
        newKey = newKey,
    )

    init {
        syncClosed()
    }

    /** True once the write is done; the window closes from it. */
    val done: StateFlow<Boolean> get() = write.done

    /** The row as last read, for the window's text (the member's name, the kind). */
    fun row(): CreditRequest? = request()

    /** Checks the input and starts the write on the app scope, so it is announced even if the window has gone. */
    fun submit() = write.submit()

    /** As [submit], but waits for the outcome. True once it is written. */
    suspend fun confirm(): Boolean = write.confirm()

    fun setNote(text: String) {
        _state.update { it.copy(note = text.take(NOTE_CHARS)) }
        write.inputsChanged()
    }

    /** Turns "no expiry" on or off and, when a [date] is given, picks it; the first date after "no expiry" goes off is [today]. */
    fun setExpiry(noExpiry: Boolean, date: LocalDate? = null) {
        _state.update {
            it.copy(noExpiry = noExpiry, expiresOn = date ?: it.expiresOn ?: if (noExpiry) null else today, expiryError = false)
        }
        write.inputsChanged()
    }

    /** Moves the chosen date by weeks and months, never before [today]. */
    fun stepExpiry(weeks: Long, months: Long) {
        _state.update { it.copy(expiresOn = PackageRules.step(it.expiresOn ?: today, weeks, months, min = today), expiryError = false) }
        write.inputsChanged()
    }

    /** True when the row is gone or not open; the window then says the request is closed. */
    private fun syncClosed() {
        val r = request()
        if (r == null || r.state != CreditRequestState.OPEN) close()
    }

    private fun close() = _state.update { it.copy(closed = true, error = REQUEST_CLOSED) }

    private suspend fun reloaded(): Boolean {
        val fresh = onStale()
        syncClosed()
        return fresh
    }

    private suspend fun failed(e: Exception) {
        _state.update { it.copy(error = errorRef(e)) }
        if (e is ApiProblem && e.code == REQUEST_CLOSED) {
            _state.update { it.copy(closed = true) }
            try {
                onStale()
            } catch (c: CancellationException) {
                throw c
            } catch (_: Exception) {
                // The lists are read again on the next visit.
            }
        }
    }

    /** The write to send, or null when the request is closed or the expiry is in the past (which then shows its red line). */
    private fun prepare(): DecideWrite? {
        if (_state.value.closed) return null
        val r = request()
        if (r == null || r.state != CreditRequestState.OPEN) {
            close()
            return null
        }
        val s = _state.value
        val withExpiry = mode == DecideMode.Approve && r.kind == CreditRequestKind.FREE_WORKOUT && !s.noExpiry
        val expires = if (withExpiry) s.expiresOn ?: today else null
        if (expires != null && expires.isBefore(today)) {
            _state.update { it.copy(expiryError = true) }
            return null
        }
        val note = s.note.trim().ifEmpty { null }
        return when (mode) {
            DecideMode.Approve -> DecideWrite.Approve(r.id, ApproveCreditRequestBody(note = note, expected_version = r.version, expires_on = expires?.toString()))
            DecideMode.Reject -> DecideWrite.Reject(r.id, RejectCreditRequestBody(note = note, expected_version = r.version))
            DecideMode.Withdraw -> DecideWrite.Withdraw(r.id, WithdrawCreditRequestBody(expected_version = r.version))
        }
    }
}
