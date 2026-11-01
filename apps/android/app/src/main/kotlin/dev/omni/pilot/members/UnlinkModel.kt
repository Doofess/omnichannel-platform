package dev.omni.pilot.members

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiNetworkError
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.couple
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.UnlinkCoupleBody
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.unlinkCouple
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.Feedback
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex

/**
 * What the unlink window holds. [version] is the couple's version, null until read; [loadError] and [error] are errorRefs.
 * [focusTick] grows each time a press found the reason missing, so the window moves focus to it.
 */
data class UnlinkState(
    val version: Int? = null,
    val loadError: String? = null,
    val reason: String = "",
    val reasonError: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val focusTick: Int = 0,
)

private const val VERSION_CONFLICT = "VERSION_CONFLICT"
private const val REASON_CHARS = 500

/**
 * Unlinking a couple (port of `UnlinkSheet.tsx`, ruling 5): a required reason and the couple's own version, read by [load]
 * when the window opens. Nothing is sent until that version is known. The server refuses while future couples sessions
 * exist (`COUPLE_HAS_FUTURE_SESSIONS`); the window stays open with the message. After a `VERSION_CONFLICT` the couple is read
 * again and [onConflict] reloads the member; the reason stays and the next press sends the new version with a new key.
 */
class UnlinkModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    private val member: () -> Member,
    private val onConflict: suspend () -> Unit = {},
    private val newKey: () -> String = ::newIdempotencyKey,
) {
    private val _state = MutableStateFlow(UnlinkState())
    val state: StateFlow<UnlinkState> = _state.asStateFlow()
    private val sending = Mutex()

    private val submission = Submission(scope) { confirm() }

    /** True once the write is done; the window closes from it. */
    val done: StateFlow<Boolean> get() = submission.done

    /** Starts [confirm] on the app scope, so the write is announced even if the window has gone. */
    fun submit() = submission.submit()
    private var key: String = newKey()

    /** True once the member has no couple any more (someone else unlinked it): the window closes. */
    val gone: Boolean get() = member().couple_id == null

    /** Reads the couple for its version. A failure shows [UnlinkState.loadError] and leaves the version unknown. */
    suspend fun load() {
        val coupleId = member().couple_id ?: return
        _state.update { it.copy(version = null, loadError = null) }
        try {
            val couple = api.couple(acting.branchId, acting.role, coupleId)
            _state.update { it.copy(version = couple.version, loadError = null) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(version = null, loadError = errorRef(e)) }
        }
    }

    fun setReason(text: String) {
        val next = text.take(REASON_CHARS)
        _state.update { it.copy(reason = next, reasonError = if (next.isNotBlank()) false else it.reasonError) }
        key = newKey()
    }

    /** Unlinks. True once it is done. A blank reason, or an unknown version, sends nothing. */
    suspend fun confirm(): Boolean {
        if (!sending.tryLock()) return false
        try {
            val s = _state.value
            val version = s.version ?: return false
            val current = member()
            val coupleId = current.couple_id ?: return false
            val reason = s.reason.trim()
            if (reason.isEmpty()) {
                _state.update { it.copy(reasonError = true, focusTick = it.focusTick + 1) }
                return false
            }
            _state.update { it.copy(busy = true, error = null) }
            try {
                api.unlinkCouple(acting.branchId, acting.role, coupleId, UnlinkCoupleBody(reason = reason, expected_version = version), Mutation(key))
                key = newKey()
                val partner = current.partner?.member_id
                if (partner != null) MemberChanges.changed(current.id, partner) else MemberChanges.changed(current.id)
                Feedback.show(K.FEEDBACK_UNLINKED)
                return true
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiNetworkError) {
                _state.update { it.copy(error = errorRef(e)) }
            } catch (e: Exception) {
                key = newKey()
                _state.update { it.copy(error = errorRef(e)) }
                if ((e as? ApiProblem)?.code == VERSION_CONFLICT) {
                    // The version is unknown until the couple is read again, so a stale one is never resent.
                    load()
                    onConflict()
                }
            }
            return false
        } finally {
            _state.update { it.copy(busy = false) }
            sending.unlock()
        }
    }
}
