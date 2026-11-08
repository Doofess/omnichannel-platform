package dev.omni.pilot.accounts

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.model.RevokeSessionsBody
import dev.omni.pilot.api.revokeMemberSessions
import dev.omni.pilot.api.revokeStaffSessions
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.Feedback
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** What the sign-out window holds. [error] is an errorRef (a catalog key or an API code); [done] closes the window. */
data class SessionsRevokeState(
    val reason: String = "",
    val busy: Boolean = false,
    val error: String? = null,
    val done: Boolean = false,
)

private const val REASON_CHARS = 500

/**
 * "Sign out of all devices" for one [subject] (P1 routes `members/{id}/sessions/revoke` and `staff/{id}/sessions/revoke`).
 * A reason is required; a blank one sends nothing and shows `common.reasonRequired`. A refusal stays in the window. After an
 * answer that may have been lost the same action goes again under the same key ([IdempotentCall]). On success the note
 * `sessions.revoked` is shown and [onDone] runs.
 */
class SessionsRevokeModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val subject: AccountSubject,
    private val onDone: suspend () -> Unit,
    private val calls: IdempotentCall = IdempotentCall(),
) {
    private val _state = MutableStateFlow(SessionsRevokeState())
    val state: StateFlow<SessionsRevokeState> = _state.asStateFlow()

    val name: String get() = subject.name

    fun setReason(text: String) {
        val next = text.take(REASON_CHARS)
        _state.update { it.copy(reason = next, error = if (it.error == K.COMMON_REASON_REQUIRED && next.isNotBlank()) null else it.error) }
    }

    /** Signs the person out. Does nothing while one is out; a blank reason sends nothing. */
    suspend fun confirm() {
        if (_state.value.busy) return
        val reason = _state.value.reason.trim()
        if (reason.isEmpty()) {
            _state.update { it.copy(error = K.COMMON_REASON_REQUIRED) }
            return
        }
        _state.update { it.copy(busy = true, error = null) }
        try {
            calls.run("revoke|${subject.javaClass.simpleName}|${subject.id}|$reason") { key ->
                val body = RevokeSessionsBody(reason = reason)
                when (subject) {
                    is AccountSubject.Member -> api.revokeMemberSessions(acting.branchId, acting.role, subject.id, body, Mutation(key))
                    is AccountSubject.Staff -> api.revokeStaffSessions(acting.branchId, acting.role, subject.id, body, Mutation(key))
                }
            }
        } catch (e: CancellationException) {
            _state.update { it.copy(busy = false) }
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(busy = false, error = errorRef(e)) }
            return
        }
        Feedback.show(K.SESSIONS_REVOKED, mapOf("name" to subject.name))
        _state.update { it.copy(busy = false, done = true) }
        try {
            onDone()
        } catch (c: CancellationException) {
            throw c
        } catch (_: Exception) {
            // Whoever listens shows its own failure on its next read.
        }
    }
}
