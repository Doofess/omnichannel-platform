package dev.omni.pilot.members

import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.api.model.ProviderProviderProfileKind
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.ui.ConfirmedWrite
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * What a pick-and-reason window holds. [error] is an errorRef. [focusTick] grows each time a press found the reason
 * missing, so the window moves focus to it. [readFailed] is true while the providers could not be read ([error] is then the
 * read's errorRef and the window offers Retry).
 */
data class AssignState(
    val picked: String? = null,
    val reason: String = "",
    val pickError: Boolean = false,
    val reasonError: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val focusTick: Int = 0,
    val readFailed: Boolean = false,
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
 * one. After a `VERSION_CONFLICT` [onConflict] reloads the page (true: fresh data arrived), the input stays, and the next
 * press sends the version [member] then returns; until a reload succeeded a press only tries it again. A press without a
 * pick or a reason shows a red line and sends nothing.
 */
abstract class AssignModel(
    scope: CoroutineScope,
    protected val member: () -> Member,
    providers: List<Provider>,
    onConflict: suspend () -> Boolean,
    newKey: () -> String,
    private val readProviders: (suspend () -> List<Provider>)? = null,
) {
    private val _providers = MutableStateFlow(providers)

    /** Every provider read for the window; [retryProviders] replaces it. */
    protected val providers: List<Provider> get() = _providers.value

    private val _state = MutableStateFlow(AssignState())
    val state: StateFlow<AssignState> = _state.asStateFlow()

    private val write = ConfirmedWrite(
        scope,
        prepare = ::prepare,
        send = { w, key -> send(w.member, w.staffId, w.reason, key) },
        onSuccess = { w -> afterSuccess(w.member, w.name) },
        onError = { e -> _state.update { it.copy(error = errorRef(e)) } },
        reload = onConflict,
        onBusy = { busy ->
            _state.update { if (busy) it.copy(busy = true, error = null, pickError = false, reasonError = false) else it.copy(busy = false) }
        },
        newKey = newKey,
    )

    /** True once the write is done; the window closes from it. */
    val done: StateFlow<Boolean> get() = write.done

    /** Checks the input and starts the write on the app scope, so it is announced even if the window has gone. */
    fun submit() = write.submit()

    /** The choices on offer; read again after [retryProviders]. */
    abstract val choices: List<Provider>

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

    /**
     * Shows [ref] (an errorRef) in the window, for a failure that happened while it was being opened, when the providers
     * could not be read. The window then shows the error with Retry and not the empty list.
     */
    fun showError(ref: String) = _state.update { it.copy(error = ref, readFailed = true) }

    /** Reads the providers again (the window's Retry). A failure shows its error again; the pick and the reason stay. */
    suspend fun retryProviders() {
        val read = readProviders ?: return
        try {
            _providers.value = read()
            _state.update { it.copy(error = null, readFailed = false) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = errorRef(e), readFailed = true) }
        }
    }

    /**
     * Checks the input and sends it. The chosen provider name once done, else null. A second press while one is out does
     * nothing.
     */
    suspend fun confirm(): String? {
        val name = nameOf(_state.value.picked)
        return if (write.confirm()) name else null
    }

    private fun nameOf(id: String?) = choices.firstOrNull { it.id == id }?.display_name ?: ""

    /** The write to send, or null when the pick or the reason is missing (which then shows its red line). */
    private fun prepare(): AssignWrite? {
        val s = _state.value
        val reason = s.reason.trim()
        // A pick that is no longer on offer (a reload changed the current provider) is cleared like a missing one.
        val picked = s.picked?.takeIf { id -> choices.any { it.id == id } }
        if (picked == null || reason.isEmpty()) {
            _state.update { it.copy(picked = picked, pickError = picked == null, reasonError = reason.isEmpty(), focusTick = it.focusTick + 1) }
            return null
        }
        return AssignWrite(member(), picked, nameOf(picked), reason)
    }
}
