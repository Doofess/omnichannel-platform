package dev.omni.pilot.members

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.UpdateClientNumberBody
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.updateClientNumber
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

/**
 * What the client-number window holds. [numberError] is an errorRef (a catalog key for the local checks, an API code for the
 * server's) shown under the number; [error] is an errorRef shown as a banner.
 */
data class ClientNumberState(
    val number: String = "",
    val numberError: String? = null,
    val reason: String = "",
    val reasonError: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val focusTick: Int = 0,
)

private val CLIENT_NUMBER = Regex("^[0-9]{4,5}$")
private val NUMBER_CODES = setOf("CLIENT_NUMBER_TAKEN", "CLIENT_NUMBER_INVALID")

/**
 * A manager corrects a member's client number (plan 38, D305; port of the desktop `ClientNumberDialog`), with a required
 * reason. It takes 4 or 5 digits (other characters are dropped as typed). The current number shows
 * `memberAdmin.sameClientNumber` and sends nothing. `CLIENT_NUMBER_TAKEN` marks the number field and keeps the reason.
 * After a `VERSION_CONFLICT` [onConflict] reloads the page (true: fresh data arrived), the input stays, and the next press
 * sends the reloaded version under a new key; the members list is told about the conflict as well.
 */
class ClientNumberModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    private val member: () -> Member?,
    onConflict: suspend () -> Boolean,
    newKey: () -> String = ::newIdempotencyKey,
) {
    private val memberId: String = member()?.id.orEmpty()

    private val _state = MutableStateFlow(ClientNumberState())
    val state: StateFlow<ClientNumberState> = _state.asStateFlow()

    private val finished = AtomicBoolean(false)

    private val write = ConfirmedWrite(
        scope,
        prepare = ::prepare,
        send = { body, key -> api.updateClientNumber(acting.branchId, acting.role, memberId, body, Mutation(key)) },
        onSuccess = {
            finished.set(true)
            MemberChanges.changed(memberId)
            Feedback.show(K.FEEDBACK_CLIENT_NUMBER)
        },
        onError = { e ->
            val code = (e as? ApiProblem)?.code
            _state.update { if (code in NUMBER_CODES) it.copy(numberError = code) else it.copy(error = errorRef(e)) }
        },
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

    private fun edit(change: (ClientNumberState) -> ClientNumberState) {
        _state.update(change)
        write.inputsChanged()
    }

    /** Digits only, at most five. */
    fun setNumber(text: String) = edit { it.copy(number = text.filter { c -> c in '0'..'9' }.take(5), numberError = null) }

    fun setReason(text: String) = edit {
        val next = text.take(MEMBERSHIP_REASON_MAX)
        it.copy(reason = next, reasonError = if (next.isNotBlank()) false else it.reasonError)
    }

    /** The body to send, or null when the input is not complete (which then shows its red lines) or the write is done. */
    private fun prepare(): UpdateClientNumberBody? {
        if (finished.get()) return null
        val current = member() ?: return null
        val s = _state.value
        val reason = s.reason.trim()
        val numberBad = when {
            !CLIENT_NUMBER.matches(s.number) -> K.MEMBER_ADMIN_CLIENT_NUMBER_HINT
            s.number == current.client_number -> K.MEMBER_ADMIN_SAME_CLIENT_NUMBER
            else -> null
        }
        if (reason.isEmpty() || numberBad != null) {
            _state.update { it.copy(numberError = numberBad, reasonError = reason.isEmpty(), focusTick = it.focusTick + 1) }
            return null
        }
        return UpdateClientNumberBody(client_number = s.number, reason = reason, expected_member_version = current.version)
    }
}
