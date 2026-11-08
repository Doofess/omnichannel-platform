package dev.omni.pilot.desk

import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.approveDeskRequest
import dev.omni.pilot.api.declineDeskRequest
import dev.omni.pilot.api.model.DeskApproveBody
import dev.omni.pilot.api.model.DeskRequestItem
import dev.omni.pilot.api.model.DeskRequestItemKind
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.onboarding.errorRef
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

enum class DeskChoice { Approve, Decline }

/**
 * What the decision window holds. [reference] is what the approver typed (six upper-case hex characters at most);
 * [error] is an errorRef; [stale] says the request was answered or changed elsewhere, so Confirm stays off; [done] closes it.
 */
data class DeskDecisionState(
    val reference: String = "",
    val busy: Boolean = false,
    val error: String? = null,
    val stale: Boolean = false,
    val done: Boolean = false,
)

private const val REFERENCE_CHARS = 6
private val STALE_CODES = setOf("DESK_REQUEST_CLOSED", "VERSION_CONFLICT")

/**
 * One approve or decline of a desk request (port of the desktop `DecisionDialog`, plus the typed reference of a sign-in
 * request, D378). Both ids go back as listed; the server refuses if either changed. Approving a `sign_in` request needs the
 * six characters the person's screen shows, typed by the approver ([setReference] keeps only hex digits, upper-cased); an
 * `attach` request, or an item from a server that names no kind, sends none. A wrong reference (`DESK_REFERENCE_MISMATCH`)
 * stays in the window with its message. A request that is closed, or changed under the approver, marks the window [stale]
 * and runs [onChanged] (the list is read again); so does a decision. After an answer that may have been lost the same
 * decision goes again under the same key ([IdempotentCall]).
 */
class DeskDecisionModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val item: DeskRequestItem,
    private val choice: DeskChoice,
    private val onChanged: suspend () -> Unit,
    private val calls: IdempotentCall = IdempotentCall(),
) {
    private val _state = MutableStateFlow(DeskDecisionState())
    val state: StateFlow<DeskDecisionState> = _state.asStateFlow()

    /** True when approving needs the reference typed. */
    val needsReference: Boolean get() = choice == DeskChoice.Approve && item.kind == DeskRequestItemKind.SIGN_IN

    /** False when stale; a sign-in approval also needs all six characters. */
    val canConfirm: Boolean
        get() {
            val s = _state.value
            return !s.stale && (!needsReference || s.reference.length == REFERENCE_CHARS)
        }

    fun setReference(raw: String) {
        val next = raw.filter { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }.uppercase().take(REFERENCE_CHARS)
        _state.update { it.copy(reference = next, error = if (it.stale) it.error else null) }
    }

    /** Sends the decision. Does nothing while one is out, when stale, or while a sign-in reference is incomplete. */
    suspend fun confirm() {
        if (_state.value.busy || !canConfirm) return
        _state.update { it.copy(busy = true, error = null) }
        val reference = _state.value.reference
        try {
            calls.run("$choice|${item.id}|${if (needsReference) reference else ""}") { key ->
                val m = Mutation(key)
                when (choice) {
                    DeskChoice.Approve -> api.approveDeskRequest(
                        acting.branchId, acting.role, item.id,
                        DeskApproveBody(member_id = item.member?.id, staff_id = item.staff?.id, reference = if (needsReference) reference else null),
                        m,
                    )
                    DeskChoice.Decline -> api.declineDeskRequest(acting.branchId, acting.role, item.id, m)
                }
            }
        } catch (e: CancellationException) {
            _state.update { it.copy(busy = false) }
            throw e
        } catch (e: Exception) {
            val stale = e is ApiProblem && e.code in STALE_CODES
            _state.update { it.copy(busy = false, error = errorRef(e), stale = stale) }
            if (stale) changed()
            return
        }
        _state.update { it.copy(busy = false, done = true) }
        changed()
    }

    /** The list is read again; a failure there shows on the list, never in this window. */
    private suspend fun changed() {
        try {
            onChanged()
        } catch (c: CancellationException) {
            throw c
        } catch (_: Exception) {
            // The list shows its own error on the next read.
        }
    }
}
