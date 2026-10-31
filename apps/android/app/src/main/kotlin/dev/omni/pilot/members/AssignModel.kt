package dev.omni.pilot.members

import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.api.model.ProviderProviderProfileKind
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.ui.ConfirmedWrite
import dev.omni.pilot.ui.WriteOutcome
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * What a pick-and-reason window holds. [error] is an errorRef. [focusTick] grows each time a press found the reason
 * missing, so the window moves focus to it.
 */
data class AssignState(
    val picked: String? = null,
    val reason: String = "",
    val pickError: Boolean = false,
    val reasonError: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val focusTick: Int = 0,
)

private const val REASON_CHARS = 500

/** What one send holds: the member as it was at the press, the pick (and its name for the note) and the reason. */
private class AssignWrite(val member: Member, val staffId: String, val name: String, val reason: String)

/** The enabled providers of [kind] other than [currentId], in the order given. */
internal fun candidates(all: List<Provider>, kind: ProviderProviderProfileKind, currentId: String?): List<Provider> =
    all.filter { p -> p.id != currentId && p.provider_profiles.any { it.kind == kind && it.enabled } }

internal val defaultKey: () -> String = ::newIdempotencyKey

/**
 * The shared part of the trainer and consultant windows (ports of `ReassignSheet.tsx` and `ConsultantSheet.tsx`): one pick
 * and a required reason. The window is one intent ([ConfirmedWrite]): its key is made when it opens and reused, with the
 * same body, for every retry after a dropped connection; another pick or reason, or any answer from the server, makes a new
 * one. After a `VERSION_CONFLICT` [onConflict] reloads the page, the input stays, and once it returned the next press sends
 * the version [member] then returns (one that threw leaves the write blocked). A press without a pick or a reason shows a
 * red line and sends nothing.
 */
abstract class AssignModel(
    scope: CoroutineScope,
    protected val member: () -> Member,
    private val onConflict: suspend () -> Unit,
    newKey: () -> String,
) {
    private val _state = MutableStateFlow(AssignState())
    val state: StateFlow<AssignState> = _state.asStateFlow()

    private val write = ConfirmedWrite<AssignWrite>(
        scope,
        send = { w, key -> send(w.member, w.staffId, w.reason, key) },
        newKey = newKey,
        onBusy = ::showBusy,
        onOutcome = ::outcome,
    )

    /** True once the write is done; the window closes from it. */
    val done: StateFlow<Boolean> get() = write.done

    /** Checks the input and starts the write on the app scope, so it is announced even if the window has gone. */
    fun submit() {
        prepare()?.let(write::submit)
    }

    /** The choices on offer. */
    protected abstract val choices: List<Provider>

    /** Sends the pick with the idempotency [key]; throws what the client throws. */
    protected abstract suspend fun send(current: Member, staffId: String, reason: String, key: String)

    /** Announces what the write touched and shows the success note. */
    protected abstract fun afterSuccess(current: Member, name: String)

    private fun edit(change: (AssignState) -> AssignState) {
        _state.update(change)
        write.inputsChanged()
    }

    fun pick(id: String) = edit { it.copy(picked = id, pickError = false) }

    fun setReason(text: String) = edit { it.copy(reason = text.take(REASON_CHARS), reasonError = false) }

    /** Shows [ref] (an errorRef) in the window, for a failure that happened while it was being opened. */
    fun showError(ref: String) = _state.update { it.copy(error = ref) }

    /**
     * Checks the input and sends it. The chosen provider name once done, else null. A second press while one is out does
     * nothing.
     */
    suspend fun confirm(): String? {
        val w = prepare() ?: return null
        return if (write.run(w) == WriteOutcome.Success) w.name else null
    }

    private fun showBusy(busy: Boolean) = _state.update {
        if (busy) it.copy(busy = true, error = null, pickError = false, reasonError = false) else it.copy(busy = false)
    }

    /** The write to send, or null when one is out or the pick or the reason is missing (which then shows its red line). */
    private fun prepare(): AssignWrite? {
        if (!write.ready) return null
        val s = _state.value
        val reason = s.reason.trim()
        val picked = s.picked
        if (picked == null || reason.isEmpty()) {
            _state.update { it.copy(pickError = picked == null, reasonError = reason.isEmpty(), focusTick = it.focusTick + 1) }
            return null
        }
        val name = choices.firstOrNull { it.id == picked }?.display_name ?: ""
        return AssignWrite(member(), picked, name, reason)
    }

    private suspend fun outcome(w: AssignWrite, outcome: WriteOutcome) {
        when (outcome) {
            WriteOutcome.Success -> afterSuccess(w.member, w.name)
            is WriteOutcome.Failed -> _state.update { it.copy(error = errorRef(outcome.error)) }
            is WriteOutcome.Conflict -> {
                _state.update { it.copy(error = errorRef(outcome.error)) }
                write.reloadAfterConflict(onConflict)
            }
        }
    }
}
