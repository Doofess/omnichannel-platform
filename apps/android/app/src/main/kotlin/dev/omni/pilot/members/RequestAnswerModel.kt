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
 * A `VERSION_CONFLICT` reloads the page through [onConflict] (true: fresh data arrived) and keeps the window; the next press
 * sends the new version with a new key, and until a reload succeeded a press only tries it again ([ConfirmedWrite]). A closed
 * or already answered request shows its text and reloads too.
 */
class RequestAnswerModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    private val member: () -> Member,
    val action: RequestAction,
    private val onConflict: suspend () -> Boolean,
    newKey: () -> String = ::newIdempotencyKey,
) {
    private val openedId: String? = member().open_couple_request?.id
    @Volatile private var lastKnown: MemberOpenCoupleRequest? = member().open_couple_request

    private val _state = MutableStateFlow(RequestAnswerState())
    val state: StateFlow<RequestAnswerState> = _state.asStateFlow()

    private val write = ConfirmedWrite(
        scope,
        prepare = ::prepare,
        send = { w, key -> send(w.request, key) },
        onSuccess = { w ->
            MemberChanges.changed(w.memberId, w.request.other_member_id)
            Feedback.show(if (action is RequestAction.Desk) K.FEEDBACK_DESK_ANSWERED else K.FEEDBACK_LINK_WITHDRAWN)
        },
        onError = ::showError,
        reload = onConflict,
        onBusy = { busy -> _state.update { if (busy) it.copy(busy = true, error = null) else it.copy(busy = false) } },
        newKey = newKey,
    )

    /** True once the write is done; the window closes from it. */
    val done: StateFlow<Boolean> get() = write.done

    /** Checks the input and starts the write on the app scope, so it is announced even if the window has gone. */
    fun submit() = write.submit()

    /** The member's open request as the page has it now, or null when it is not that request any more. */
    val request: MemberOpenCoupleRequest? get() = member().open_couple_request?.takeIf { it.id == openedId }

    /**
     * The request as last seen: the window keeps naming it after a reload drops it, while it shows why. Reading it writes
     * nothing (it is read during composition); the copy is kept when the window opens and at each press.
     */
    val shown: MemberOpenCoupleRequest? get() = request ?: lastKnown

    /**
     * True once the page no longer has the request this window opened on, after a version conflict or a change made
     * elsewhere: the window closes. Not after the server said the request is closed or answered; the window then stays
     * open with that text until Back.
     */
    val gone: Boolean get() = request == null && !_state.value.closed

    /** Sends the answer or the withdraw. True once it is done. A second press while one is out does nothing. */
    suspend fun confirm(): Boolean = write.confirm()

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

    /** The write to send, or null when the server already closed the request or the page no longer has it. */
    private fun prepare(): RequestWrite? {
        val current = member()
        if (_state.value.closed) return null
        request?.let { lastKnown = it }
        return RequestWrite(current.id, request ?: return null)
    }

    /** Shows the failure. A closed or answered request also raises the flag (before the reload, so the host keeps the window) and reloads. */
    private suspend fun showError(e: Exception) {
        val code = (e as? ApiProblem)?.code
        val closed = code == COUPLE_REQUEST_CLOSED || code == COUPLE_REQUEST_ANSWERED
        _state.update { it.copy(error = errorRef(e), closed = it.closed || closed) }
        if (closed) onConflict()
    }
}
