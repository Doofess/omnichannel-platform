package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.linkCouple
import dev.omni.pilot.api.member
import dev.omni.pilot.api.model.LinkCoupleBody
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.ConfirmedWrite
import dev.omni.pilot.ui.Feedback
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * What the link screen shows. [member] is the member being linked; [error] is an errorRef for reading it. [picked] is the
 * member the confirm window is open for; [windowError] is an errorRef shown in it. The search list is in
 * [LinkPartnerViewModel.partners].
 */
data class LinkPartnerState(
    val member: Member? = null,
    val loading: Boolean = true,
    val error: String? = null,
    val picked: Member? = null,
    val busy: Boolean = false,
    val windowError: String? = null,
)

/**
 * Linking a member with a partner (port of `LinkPartner.tsx`, ruling 4, D224, D315): the search is narrowed to the member's
 * own trainer, and a pick opens a confirm window that names both (D278). Confirming links the two at once, sending both
 * versions. The window is one intent: its key is made when it opens and reused for every retry after a dropped
 * connection; any answer from the server, or another pick, makes a new one. After a `VERSION_CONFLICT` both members are
 * read again, and the next press sends the new versions. The send runs on [scope], the app's, so a link the server may
 * have taken is still announced after the screen has gone.
 */
class LinkPartnerViewModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    private val memberId: String,
    debounceMs: Long = 300,
    newKey: () -> String = ::newIdempotencyKey,
) {
    private val role: ActingRole = acting.role
    private val _state = MutableStateFlow(LinkPartnerState())
    val state: StateFlow<LinkPartnerState> = _state.asStateFlow()
    private val gen = AtomicInteger()

    /** The trainer-narrowed search behind the picker. */
    val partners = PartnerSearch(api, acting, debounceMs)

    private val write = ConfirmedWrite(
        scope,
        prepare = { _state.value.let { s -> s.member?.let { me -> s.picked?.let { other -> me to other } } } },
        send = { (me, other), key ->
            api.linkCouple(
                acting.branchId, role,
                LinkCoupleBody(member_ids = listOf(me.id, other.id), expected_member_versions = listOf(me.version, other.version)),
                Mutation(key),
            )
        },
        onSuccess = { (me, other) ->
            _state.update { it.copy(picked = null) }
            MemberChanges.changed(me.id, other.id)
            Feedback.show(K.FEEDBACK_LINKED, mapOf("a" to me.display_name, "b" to other.display_name))
        },
        onError = { e ->
            _state.update { it.copy(windowError = errorRef(e)) }
            // Someone linked the member since the page was read: announce both, so the member page reads itself again.
            val picked = _state.value.picked
            if (e is ApiProblem && e.code == "MEMBER_ALREADY_LINKED" && picked != null) MemberChanges.changed(memberId, picked.id)
        },
        reload = ::readBoth,
        onBusy = { busy -> _state.update { if (busy) it.copy(busy = true, windowError = null) else it.copy(busy = false) } },
        newKey = newKey,
    )

    /** True once the link is made; the screen goes back from it. */
    val done: StateFlow<Boolean> get() = write.done

    /** Sends the link on the app scope, so it is announced even if the screen has gone. */
    fun submit() = write.submit()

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
        _state.value.member?.assigned_trainer?.staff_id?.let { partners.first(it) }
    }

    /** Types [text]; the list follows the debounce after the last key. */
    suspend fun search(text: String) {
        val trainer = _state.value.member?.assigned_trainer?.staff_id ?: return
        partners.search(text, trainer)
    }

    /** Reads both members again, for their versions; true when both arrived. */
    private suspend fun readBoth(): Boolean {
        val s = _state.value
        val other = s.picked ?: return false
        return try {
            val me = api.member(acting.branchId, role, memberId)
            val fresh = api.member(acting.branchId, role, other.id)
            _state.update { it.copy(member = me, picked = if (it.picked?.id == fresh.id) fresh else it.picked) }
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            false
        }
    }

    /** Opens the confirm window for [m]. */
    fun pick(m: Member) {
        _state.update { it.copy(picked = m, windowError = null) }
        write.inputsChanged()
    }

    /** Closes the confirm window and sends nothing. */
    fun dismiss() {
        _state.update { it.copy(picked = null, windowError = null) }
        write.inputsChanged()
    }

    /** Links the pair. True once it is done; a refusal keeps the window open with its error. */
    suspend fun confirm(): Boolean = write.confirm()
}
