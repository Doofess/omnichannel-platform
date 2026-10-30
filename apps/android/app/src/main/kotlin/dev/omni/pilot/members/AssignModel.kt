package dev.omni.pilot.members

import dev.omni.pilot.api.ApiNetworkError
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.api.model.ProviderProviderProfileKind
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.onboarding.errorRef
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex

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

private const val VERSION_CONFLICT = "VERSION_CONFLICT"
private const val REASON_CHARS = 500

/** The enabled providers of [kind] other than [currentId], in the order given. */
internal fun candidates(all: List<Provider>, kind: ProviderProviderProfileKind, currentId: String?): List<Provider> =
    all.filter { p -> p.id != currentId && p.provider_profiles.any { it.kind == kind && it.enabled } }

internal val defaultKey: () -> String = ::newIdempotencyKey

/**
 * The shared part of the trainer and consultant windows (ports of `ReassignSheet.tsx` and `ConsultantSheet.tsx`): one pick
 * and a required reason. The window is one intent: its key is made when it opens and reused for every retry after a
 * dropped connection; another pick or reason, or any answer from the server, makes a new one. After a `VERSION_CONFLICT`
 * [onConflict] reloads the page, the input stays, and the next press sends the version [member] then returns. A press
 * without a pick or a reason shows a red line and sends nothing.
 */
abstract class AssignModel(
    scope: CoroutineScope,
    protected val member: () -> Member,
    private val onConflict: suspend () -> Unit,
    private val newKey: () -> String,
) {
    private val _state = MutableStateFlow(AssignState())
    val state: StateFlow<AssignState> = _state.asStateFlow()
    private val sending = Mutex()
    private val submission = Submission(scope) { confirm() != null }

    /** True once the write is done; the window closes from it. */
    val done: StateFlow<Boolean> get() = submission.done

    /** Starts [confirm] on the app scope, so the write is announced even if the window has gone. */
    fun submit() = submission.submit()
    private var key: String = newKey()

    /** The choices on offer. */
    protected abstract val choices: List<Provider>

    /** Sends the pick with the idempotency [key]; throws what the client throws. */
    protected abstract suspend fun send(current: Member, staffId: String, reason: String, key: String)

    /** Announces what the write touched and shows the success note. */
    protected abstract fun afterSuccess(current: Member, name: String)

    private fun edit(change: (AssignState) -> AssignState) {
        _state.update(change)
        key = newKey()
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
        if (!sending.tryLock()) return null
        try {
            val s = _state.value
            val reason = s.reason.trim()
            val picked = s.picked
            if (picked == null || reason.isEmpty()) {
                _state.update { it.copy(pickError = picked == null, reasonError = reason.isEmpty(), focusTick = it.focusTick + 1) }
                return null
            }
            val current = member()
            val name = choices.firstOrNull { it.id == picked }?.display_name ?: ""
            _state.update { it.copy(busy = true, error = null, pickError = false, reasonError = false) }
            try {
                send(current, picked, reason, key)
                key = newKey()
                afterSuccess(current, name)
                return name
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
            return null
        } finally {
            _state.update { it.copy(busy = false) }
            sending.unlock()
        }
    }
}
