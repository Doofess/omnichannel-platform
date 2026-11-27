package dev.omni.pilot.accounts

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.model.RecoveryBody
import dev.omni.pilot.api.recoverAccount
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.onboarding.normalizePhone
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.Feedback
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * What the number-change window holds. [phone] starts empty (the field shows the grey example); [phoneError] is `PHONE_INVALID` after a
 * number that is not a phone number; [error] is an errorRef (the server's refusal or a network failure); [done] closes it.
 */
data class RecoveryState(
    val phone: String = "",
    val idChecked: Boolean = false,
    val reason: String = "",
    val busy: Boolean = false,
    val phoneError: String? = null,
    val error: String? = null,
    val done: Boolean = false,
)

private const val REASON_CHARS = 200
private const val PHONE_CHARS = 20

/**
 * A number change for one [subject] after an ID check at the desk (P1 route `POST /recoveries`, `accounts.recover`). The body
 * names exactly one of the member and the staff member, the number as E.164 and `id_checked = true`. Nothing is sent until the
 * ID check is ticked and a reason is written ([canConfirm]), nor for a number [normalizePhone] rejects. A refusal (for example
 * `PHONE_ALREADY_BOUND`) stays in the window. After an answer that may have been lost the same change goes again under the same
 * key ([IdempotentCall]). On success the note `recovery.done` is shown and [onDone] runs (the page or list reads again).
 */
class RecoveryModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val subject: AccountSubject,
    private val onDone: suspend () -> Unit,
    private val calls: IdempotentCall = IdempotentCall(),
) {
    private val _state = MutableStateFlow(RecoveryState())
    val state: StateFlow<RecoveryState> = _state.asStateFlow()

    val name: String get() = subject.name

    /** True once the ID check is ticked and a reason is written. */
    val canConfirm: Boolean get() = _state.value.let { it.idChecked && it.reason.isNotBlank() }

    fun setPhone(text: String) = _state.update { it.copy(phone = text.take(PHONE_CHARS), phoneError = null, error = null) }

    fun setIdChecked(checked: Boolean) = _state.update { it.copy(idChecked = checked) }

    fun setReason(text: String) = _state.update { it.copy(reason = text.take(REASON_CHARS)) }

    /** Changes the number. Does nothing while one is out or while [canConfirm] is false; an invalid number sets [RecoveryState.phoneError]. */
    suspend fun confirm() {
        if (_state.value.busy || !canConfirm) return
        val phone = normalizePhone(_state.value.phone.trim())
        if (phone == null) {
            _state.update { it.copy(phoneError = "PHONE_INVALID") }
            return
        }
        val reason = _state.value.reason.trim()
        _state.update { it.copy(busy = true, error = null, phoneError = null) }
        try {
            calls.run("recover|${subject.javaClass.simpleName}|${subject.id}|$phone|$reason") { key ->
                val body = RecoveryBody(
                    member_id = (subject as? AccountSubject.Member)?.id,
                    staff_id = (subject as? AccountSubject.Staff)?.id,
                    new_phone_e164 = phone,
                    id_checked = true,
                    reason = reason,
                )
                api.recoverAccount(acting.branchId, acting.role, body, Mutation(key))
            }
        } catch (e: CancellationException) {
            _state.update { it.copy(busy = false) }
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(busy = false, error = errorRef(e)) }
            return
        }
        Feedback.show(K.RECOVERY_DONE, mapOf("name" to subject.name))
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
