package dev.omni.pilot.home

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiNetworkError
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.confirmCoupleRequest
import dev.omni.pilot.api.declineCoupleRequest
import dev.omni.pilot.api.model.MemberCoupleRequest
import dev.omni.pilot.api.myCoupleRequests
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.FeedbackLine
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex

/**
 * [requests] are the open link requests waiting for this member. [busyId] is the request being answered, [declining] the
 * one whose decline window is open. [errors] maps a request id to an errorRef, or to `couple.card.contactReception`.
 */
data class CoupleRequestsState(
    val requests: List<MemberCoupleRequest> = emptyList(),
    val busyId: String? = null,
    val declining: String? = null,
    val errors: Map<String, String> = emptyMap(),
)

private val MEMBER_READABLE = setOf("COUPLE_REQUEST_CLOSED", "COUPLE_REQUEST_ANSWERED")
private val GENERIC_STATUSES = setOf(401, 408, 429)

/**
 * What a member is told about a failed answer (port of `errorMessage` in `CoupleRequestCard.tsx`): a 4xx refusal is
 * written for staff (a trainer mismatch, an existing partner), so the member is told to ask reception. The closed and
 * answered codes already read well; sign-in, timeouts, rate limits and everything else keep their generic text.
 */
fun memberCardError(e: Throwable): String =
    if (e is ApiProblem && e.status in 400..499 && e.code !in MEMBER_READABLE && e.status !in GENERIC_STATUSES) {
        K.COUPLE_CARD_CONTACT_RECEPTION
    } else {
        errorRef(e)
    }

/**
 * The member's link requests on Home (port of `CoupleRequestCards`, D243). Only a member reads them; any other role makes
 * no call. An answer writes once, shows its note and reads the list again; a failure keeps the card and does not read.
 * A key is kept after a dropped connection and renewed after any server answer.
 */
class CoupleRequestsViewModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val newKey: () -> String = ::newIdempotencyKey,
) {
    private val _state = MutableStateFlow(CoupleRequestsState())
    val state: StateFlow<CoupleRequestsState> = _state.asStateFlow()

    private val sending = Mutex()
    private var confirmKey: Pair<String, String>? = null
    private var declineKey: Pair<String, String>? = null

    private val isMember get() = acting.role == ActingRole.member

    suspend fun refresh() {
        if (!isMember) return
        try {
            val list = api.myCoupleRequests(acting.branchId)
            _state.update { it.copy(requests = list) }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // The cards on show stay; the next visit reads again.
        }
    }

    private fun keyFor(id: String, held: Pair<String, String>?): String = if (held?.first == id) held.second else newKey()

    suspend fun confirm(id: String) {
        if (!isMember || !sending.tryLock()) return
        try {
            val request = _state.value.requests.firstOrNull { it.id == id } ?: return
            _state.update { it.copy(busyId = id, errors = it.errors - id) }
            val key = keyFor(id, confirmKey)
            confirmKey = id to key
            try {
                val done = api.confirmCoupleRequest(acting.branchId, id, Mutation(key))
                confirmKey = null
                if (done.state == "linked") {
                    Feedback.show(K.FEEDBACK_COUPLE_LINKED, mapOf("name" to request.partner_name))
                } else {
                    Feedback.show(
                        K.FEEDBACK_COUPLE_CONFIRMED,
                        lines = listOf(FeedbackLine(K.FEEDBACK_COUPLE_CONFIRMED_LINE, mapOf("name" to request.partner_name))),
                    )
                }
                refresh()
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiNetworkError) {
                // The server may not have heard: the same key goes again and it answers once.
                fail(id, e)
            } catch (e: Exception) {
                confirmKey = null
                fail(id, e)
            }
        } finally {
            _state.update { it.copy(busyId = null) }
            sending.unlock()
        }
    }

    /** Opens the decline window for [id]; nothing is sent. */
    fun askDecline(id: String) {
        _state.update { it.copy(declining = id, errors = it.errors - id) }
    }

    fun dismissDecline() {
        _state.update { it.copy(declining = null) }
    }

    /** Sends the decline for the open window and closes it, whatever the answer. */
    suspend fun decline() {
        if (!isMember || !sending.tryLock()) return
        try {
            val id = _state.value.declining ?: return
            _state.update { it.copy(busyId = id, errors = it.errors - id) }
            val key = keyFor(id, declineKey)
            declineKey = id to key
            try {
                api.declineCoupleRequest(acting.branchId, id, Mutation(key))
                declineKey = null
                _state.update { it.copy(declining = null) }
                Feedback.show(K.FEEDBACK_COUPLE_DECLINED)
                refresh()
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiNetworkError) {
                _state.update { it.copy(declining = null) }
                fail(id, e)
            } catch (e: Exception) {
                declineKey = null
                _state.update { it.copy(declining = null) }
                fail(id, e)
            }
        } finally {
            _state.update { it.copy(busyId = null) }
            sending.unlock()
        }
    }

    private fun fail(id: String, e: Throwable) {
        _state.update { it.copy(errors = it.errors + (id to memberCardError(e))) }
    }
}
