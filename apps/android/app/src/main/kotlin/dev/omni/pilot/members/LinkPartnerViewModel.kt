package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiNetworkError
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.createCoupleRequest
import dev.omni.pilot.api.member
import dev.omni.pilot.api.members
import dev.omni.pilot.api.model.CreateCoupleRequestBody
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.FeedbackLine
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex

/**
 * What the link screen shows. [member] is the member being linked; [error] is an errorRef for reading it. [picked] is the
 * member the confirm window is open for; [windowError] is an errorRef shown in it.
 */
data class LinkPartnerState(
    val member: Member? = null,
    val loading: Boolean = true,
    val error: String? = null,
    val text: String = "",
    val results: List<Member> = emptyList(),
    val searched: Boolean = false,
    val searchError: String? = null,
    val picked: Member? = null,
    val busy: Boolean = false,
    val windowError: String? = null,
)

/**
 * Linking a member with a partner (port of `LinkPartner.tsx`, ruling 4, D224, D241): the search is narrowed to the member's
 * own trainer, and a pick opens a confirm window that names both. Confirming sends a link request (both members then
 * confirm it, D278). The window is one intent: its key is made when it opens and reused for every retry after a dropped
 * connection; any answer from the server, or another pick, makes a new one. The send runs on [scope], the app's, so a
 * request the server may have taken is still announced after the screen has gone.
 */
class LinkPartnerViewModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    private val memberId: String,
    private val debounceMs: Long = 300,
    private val newKey: () -> String = ::newIdempotencyKey,
) {
    private val role: ActingRole = acting.role
    private val _state = MutableStateFlow(LinkPartnerState())
    val state: StateFlow<LinkPartnerState> = _state.asStateFlow()
    private val gen = AtomicInteger()
    private val sending = Mutex()
    private var key: String = newKey()
    private val submission = Submission(scope) { confirm() }

    /** True once the request is sent; the screen goes back from it. */
    val done: StateFlow<Boolean> get() = submission.done

    /** Starts [confirm] on the app scope, so the request is announced even if the screen has gone. */
    fun submit() = submission.submit()

    /** Reads the member, then the first page of candidates (only when the member has a trainer). */
    suspend fun load() {
        val mine = gen.incrementAndGet()
        try {
            val m = api.member(acting.branchId, role, memberId)
            if (mine != gen.get()) return
            _state.update { it.copy(member = m, loading = false, error = null) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (mine == gen.get()) _state.update { it.copy(loading = false, error = errorRef(e)) }
            return
        }
        query(mine)
    }

    /** Types [text]; the list follows [debounceMs] after the last key. A newer key supersedes this call. */
    suspend fun search(text: String) {
        val mine = gen.incrementAndGet()
        _state.update { it.copy(text = text) }
        if (debounceMs > 0) delay(debounceMs)
        if (mine != gen.get()) return
        query(mine)
    }

    private suspend fun query(mine: Int) {
        val s = _state.value
        val trainer = s.member?.assigned_trainer?.staff_id ?: return
        try {
            val page = api.members(acting.branchId, role, s.text.trim().ifEmpty { null }, trainer, null)
            if (mine == gen.get()) _state.update { it.copy(results = page.data, searched = true, searchError = null) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (mine == gen.get()) _state.update { it.copy(searchError = errorRef(e)) }
        }
    }

    /** Opens the confirm window for [m]. */
    fun pick(m: Member) {
        _state.update { it.copy(picked = m, windowError = null) }
        key = newKey()
    }

    /** Closes the confirm window and sends nothing. */
    fun dismiss() {
        _state.update { it.copy(picked = null, windowError = null) }
        key = newKey()
    }

    /** Sends the link request. True once it is done; a refusal keeps the window open with its error. */
    suspend fun confirm(): Boolean {
        if (!sending.tryLock()) return false
        try {
            val s = _state.value
            val me = s.member ?: return false
            val other = s.picked ?: return false
            _state.update { it.copy(busy = true, windowError = null) }
            try {
                api.createCoupleRequest(acting.branchId, role, CreateCoupleRequestBody(member_ids = listOf(me.id, other.id)), Mutation(key))
                key = newKey()
                _state.update { it.copy(picked = null) }
                MemberChanges.changed(me.id, other.id)
                Feedback.show(K.FEEDBACK_LINK_REQUESTED, lines = listOf(FeedbackLine(K.PARTNER_WINDOW)))
                return true
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiNetworkError) {
                // The server may not have heard: the same key goes again and it answers once.
                _state.update { it.copy(windowError = errorRef(e)) }
            } catch (e: Exception) {
                key = newKey()
                _state.update { it.copy(windowError = errorRef(e)) }
            }
            return false
        } finally {
            _state.update { it.copy(busy = false) }
            sending.unlock()
        }
    }
}
