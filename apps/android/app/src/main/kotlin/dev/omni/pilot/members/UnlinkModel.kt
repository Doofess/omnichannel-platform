package dev.omni.pilot.members

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.couple
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.UnlinkCoupleBody
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.unlinkCouple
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

private const val REASON_CHARS = 500

/** What one send holds: the couple, the couple's version as it was read, who is announced, and the reason. */
private class UnlinkWrite(val coupleId: String, val memberIds: List<String>, val request: UnlinkCoupleBody)

/**
 * Unlinking a couple (port of `UnlinkSheet.tsx`, ruling 5): a required reason and the couple's own version, read by [load]
 * when the window opens. Nothing is sent until that version is known. The server refuses while future couples sessions
 * exist (`COUPLE_HAS_FUTURE_SESSIONS`); the window stays open with the message. After a `VERSION_CONFLICT` the couple is read
 * again and [onConflict] reloads the member; the reason stays and, once both were read, the next press sends the new version
 * with a new key (a couple that could not be read, or a reload that threw, leaves the write blocked, see [ConfirmedWrite]).
 */
class UnlinkModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    private val member: () -> Member,
    private val onConflict: suspend () -> Unit = {},
    newKey: () -> String = ::newIdempotencyKey,
) {
    private val _state = MutableStateFlow(UnlinkState())
    val state: StateFlow<UnlinkState> = _state.asStateFlow()

    private val write = ConfirmedWrite<UnlinkWrite>(
        scope,
        send = { w, key -> api.unlinkCouple(acting.branchId, acting.role, w.coupleId, w.request, Mutation(key)) },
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

    /** True once the member has no couple any more (someone else unlinked it): the window closes. */
    val gone: Boolean get() = member().couple_id == null

    /** Reads the couple for its version. A failure shows [UnlinkState.loadError] and leaves the version unknown. */
    suspend fun load() {
        readCouple()
    }

    /** As [load]; true when the version is known now. */
    private suspend fun readCouple(): Boolean {
        val coupleId = member().couple_id ?: return false
        _state.update { it.copy(version = null, loadError = null) }
        try {
            val couple = api.couple(acting.branchId, acting.role, coupleId)
            _state.update { it.copy(version = couple.version, loadError = null) }
            return true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(version = null, loadError = errorRef(e)) }
            return false
        }
    }

    fun setReason(text: String) {
        val next = text.take(REASON_CHARS)
        _state.update { it.copy(reason = next, reasonError = if (next.isNotBlank()) false else it.reasonError) }
        write.inputsChanged()
    }

    /** Unlinks. True once it is done. A blank reason, or an unknown version, sends nothing. */
    suspend fun confirm(): Boolean = prepare()?.let { write.run(it) } == WriteOutcome.Success

    private fun showBusy(busy: Boolean) = _state.update { if (busy) it.copy(busy = true, error = null) else it.copy(busy = false) }

    /** The write to send, or null when one is out, the version or the couple is unknown or the reason is blank. */
    private fun prepare(): UnlinkWrite? {
        if (!write.ready) return null
        val s = _state.value
        val version = s.version ?: return null
        val current = member()
        val coupleId = current.couple_id ?: return null
        val reason = s.reason.trim()
        if (reason.isEmpty()) {
            _state.update { it.copy(reasonError = true, focusTick = it.focusTick + 1) }
            return null
        }
        val partner = current.partner?.member_id
        return UnlinkWrite(coupleId, listOfNotNull(current.id, partner), UnlinkCoupleBody(reason = reason, expected_version = version))
    }

    private suspend fun outcome(w: UnlinkWrite, outcome: WriteOutcome) {
        when (outcome) {
            WriteOutcome.Success -> {
                MemberChanges.changed(*w.memberIds.toTypedArray())
                Feedback.show(K.FEEDBACK_UNLINKED)
            }
            is WriteOutcome.Failed -> _state.update { it.copy(error = errorRef(outcome.error)) }
            is WriteOutcome.Conflict -> {
                _state.update { it.copy(error = errorRef(outcome.error)) }
                // The version is unknown until the couple is read again, so a stale one is never resent.
                write.reloadAfterConflict {
                    val read = readCouple()
                    onConflict()
                    check(read) { "the couple was not read" }
                }
            }
        }
    }
}
