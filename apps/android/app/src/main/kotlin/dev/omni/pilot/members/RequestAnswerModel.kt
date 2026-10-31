package dev.omni.pilot.members

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.deskAnswerCoupleRequest
import dev.omni.pilot.api.model.CoupleRequestAnswer
import dev.omni.pilot.api.model.DeskAnswerCoupleRequestBody
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.MemberOpenCoupleRequest
import dev.omni.pilot.api.model.WithdrawCoupleRequestBody
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.withdrawCoupleRequest
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.ConfirmedWrite
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.WriteOutcome
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** What a button on the request row asks for: an answer at the desk for [memberId] ([name] is for the label), or a withdraw. */
sealed interface RequestAction {
    /** [answer] is `confirm` or `decline`. */
    data class Desk(val memberId: String, val name: String, val answer: String) : RequestAction

    data object Withdraw : RequestAction
}

/** What the request window holds. [error] is an errorRef. */
data class RequestAnswerState(val busy: Boolean = false, val error: String? = null, val closed: Boolean = false)

private const val COUPLE_REQUEST_CLOSED = "COUPLE_REQUEST_CLOSED"
private const val COUPLE_REQUEST_ANSWERED = "COUPLE_REQUEST_ANSWERED"

/** What one send holds: the member the window is on and the request as it was at the press (its version goes with a withdraw). */
private class RequestWrite(val memberId: String, val request: MemberOpenCoupleRequest)

/**
 * The question before a desk answer or a withdraw, and the write (port of the desktop `RequestDialog`, D278, D201). The
 * window opens on a button and sends nothing until [confirm]. [member] is read live, so the request (and its version) is
 * always the page's latest; the window is [gone] once the member has no open request with the id it opened on.
 * A `VERSION_CONFLICT` reloads the page through [onConflict] and keeps the window; once the reload returned, the next press
 * sends the new version with a new key (one that threw leaves the write blocked, see [ConfirmedWrite]). A closed or already
 * answered request shows its text and reloads too.
 */
class RequestAnswerModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    private val member: () -> Member,
    val action: RequestAction,
    private val onConflict: suspend () -> Unit,
    newKey: () -> String = ::newIdempotencyKey,
) {
    private val openedId: String? = member().open_couple_request?.id
    private var lastKnown: MemberOpenCoupleRequest? = member().open_couple_request

    private val _state = MutableStateFlow(RequestAnswerState())
    val state: StateFlow<RequestAnswerState> = _state.asStateFlow()

    private val write = ConfirmedWrite<RequestWrite>(
        scope,
        send = { w, key -> send(w.request, key) },
        newKey = newKey,
        onBusy = ::showBusy,
        onOutcome = ::outcome,
    )

    /** True once the write is done; the window closes from it. */
    val done: StateFlow<Boolean> get() = write.done

    /** Checks the request and starts the write on the app scope, so it is announced even if the window has gone. */
    fun submit() {
        prepare()?.let(write::submit)
    }

    /** The member's open request as the page has it now, or null when it is not that request any more. */
    val request: MemberOpenCoupleRequest? get() = member().open_couple_request?.takeIf { it.id == openedId }

    /** The request as last seen: the window keeps naming it after a reload drops it, while it shows why. */
    val shown: MemberOpenCoupleRequest? get() = (request ?: lastKnown).also { lastKnown = it }

    /**
     * True once the page no longer has the request this window opened on, after a version conflict or a change made
     * elsewhere: the window closes. Not after the server said the request is closed or answered; the window then stays
     * open with that text until Back.
     */
    val gone: Boolean get() = request == null && !_state.value.closed

    /** Sends the answer or the withdraw. True once it is done. A second press while one is out does nothing. */
    suspend fun confirm(): Boolean = prepare()?.let { write.run(it) } == WriteOutcome.Success

    private suspend fun send(req: MemberOpenCoupleRequest, key: String) {
        when (val a = action) {
            is RequestAction.Desk -> api.deskAnswerCoupleRequest(
                acting.branchId, acting.role, req.id,
                DeskAnswerCoupleRequestBody(member_id = a.memberId, answer = CoupleRequestAnswer.valueOf(a.answer)), Mutation(key),
            )
            RequestAction.Withdraw -> api.withdrawCoupleRequest(
                acting.branchId, acting.role, req.id, WithdrawCoupleRequestBody(expected_version = req.version), Mutation(key),
            )
        }
    }

    private fun showBusy(busy: Boolean) = _state.update { if (busy) it.copy(busy = true, error = null) else it.copy(busy = false) }

    /** The write to send, or null when one is out, the server already closed the request, or the page no longer has it. */
    private fun prepare(): RequestWrite? {
        if (!write.ready) return null
        val current = member()
        if (_state.value.closed) return null
        return RequestWrite(current.id, request ?: return null)
    }

    private suspend fun outcome(w: RequestWrite, outcome: WriteOutcome) {
        when (outcome) {
            WriteOutcome.Success -> {
                MemberChanges.changed(w.memberId, w.request.other_member_id)
                Feedback.show(if (action is RequestAction.Desk) K.FEEDBACK_DESK_ANSWERED else K.FEEDBACK_LINK_WITHDRAWN)
            }
            is WriteOutcome.Conflict -> {
                _state.update { it.copy(error = errorRef(outcome.error)) }
                write.reloadAfterConflict(onConflict)
            }
            is WriteOutcome.Failed -> {
                val code = (outcome.error as? ApiProblem)?.code
                val closed = code == COUPLE_REQUEST_CLOSED || code == COUPLE_REQUEST_ANSWERED
                // The flag goes up before the reload, so the host does not close the window when the request disappears.
                _state.update { it.copy(error = errorRef(outcome.error), closed = it.closed || closed) }
                if (closed) reloadQuietly()
            }
        }
    }

    /** Reads the page again for a closed request; a reload that failed changes nothing here (the window stays as it is). */
    private suspend fun reloadQuietly() {
        try {
            onConflict()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // The window keeps naming the request it last saw.
        }
    }
}
