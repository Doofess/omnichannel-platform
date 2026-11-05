package dev.omni.pilot.members

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.model.ActivityBody
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.setMemberActivity
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.ConfirmedWrite
import dev.omni.pilot.ui.Feedback
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** What the activity window holds. [error] is an errorRef. [focusTick] grows each time a press found the reason missing. */
data class ActivityState(
    val reason: String = "",
    val reasonError: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val focusTick: Int = 0,
)

/** The longest reason the server takes. Shared by the three membership windows. */
internal const val MEMBERSHIP_REASON_MAX = 500

/**
 * The reload a membership window gives its [ConfirmedWrite]: it reads the page again, and then announces the member, so the
 * members list reads again too (it re-queries on any event). The announcement comes after the reload, never before, so the
 * page's own re-read, which an event starts, cannot take over the window's reload and leave the write blocked. The page
 * announces nothing when it reloads, so this cannot loop.
 */
internal fun reloadAndAnnounce(memberId: String, onConflict: suspend () -> Boolean): suspend () -> Boolean = {
    try {
        onConflict()
    } finally {
        MemberChanges.changed(memberId)
    }
}

/**
 * A manager switches a membership active or inactive (plan 38, D098, D345; port of the desktop `ActivityDialog`), with a
 * required reason. One step: the title, the text and the reason are the confirmation.
 *
 * - The direction is fixed when the window opens: [activating] is computed once from the member then. A `VERSION_CONFLICT`
 *   reload changes only the version that is sent, never the direction, even when another manager switched the member since.
 * - The note follows the member the server answered, not the page's re-read member.
 * - After a conflict [onConflict] reloads the page (true: fresh data arrived), the reason stays, and the next press sends the
 *   reloaded version under a new key ([ConfirmedWrite]). The members list is told about the conflict as well.
 * - A press once the write is done sends nothing more, whichever way the window was pressed.
 */
class ActivityModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    private val member: () -> Member?,
    onConflict: suspend () -> Boolean,
    newKey: () -> String = ::newIdempotencyKey,
) {
    private val memberId: String = member()?.id.orEmpty()

    /** True when this window switches the membership on; fixed at construction. */
    val activating: Boolean = member()?.active != true

    private val _state = MutableStateFlow(ActivityState())
    val state: StateFlow<ActivityState> = _state.asStateFlow()

    private val finished = AtomicBoolean(false)

    // The member the server answered, set inside the send (the success handler gets only the body).
    @Volatile private var answered: Member? = null

    private val write = ConfirmedWrite(
        scope,
        prepare = ::prepare,
        send = { body, key -> answered = api.setMemberActivity(acting.branchId, acting.role, memberId, body, Mutation(key)) },
        onSuccess = {
            finished.set(true)
            MemberChanges.changed(memberId)
            Feedback.show(if ((answered?.active ?: activating)) K.FEEDBACK_MEMBERSHIP_ACTIVATED else K.FEEDBACK_MEMBERSHIP_DEACTIVATED)
        },
        onError = { e -> _state.update { it.copy(error = errorRef(e)) } },
        reload = reloadAndAnnounce(memberId, onConflict),
        onBusy = { busy -> _state.update { if (busy) it.copy(busy = true, error = null) else it.copy(busy = false) } },
        newKey = newKey,
    )

    /** True once the write is done; the window closes from it. */
    val done: StateFlow<Boolean> get() = write.done

    /** True once the page no longer has the member: the window closes. */
    val gone: Boolean get() = member() == null

    /** Checks the input and starts the write on the app scope, so it is announced even if the window has gone. */
    fun submit() = write.submit()

    /** As [submit], but waits for the outcome. True once it is written. */
    suspend fun confirm(): Boolean = write.confirm()

    fun setReason(text: String) {
        _state.update {
            val next = text.take(MEMBERSHIP_REASON_MAX)
            it.copy(reason = next, reasonError = if (next.isNotBlank()) false else it.reasonError)
        }
        write.inputsChanged()
    }

    /** The body to send, or null when the input is not complete (which then shows its red line) or the write is done. */
    private fun prepare(): ActivityBody? {
        if (finished.get()) return null
        val current = member() ?: return null
        val reason = _state.value.reason.trim()
        if (reason.isEmpty()) {
            _state.update { it.copy(reasonError = true, focusTick = it.focusTick + 1) }
            return null
        }
        return ActivityBody(active = activating, expected_version = current.version, reason = reason)
    }
}
