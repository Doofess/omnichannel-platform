package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.members
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.staff.isStaff
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * What the Members list shows. [all] is the trainer's "all members" switch; [ownStaffId] the trainer's own card id
 * (null until read, or when they have none). [listed] is false for a trainer with no own card and the switch off: there
 * is then no list and no search.
 */
data class MembersState(
    val all: Boolean = false,
    val ownStaffId: String? = null,
    val text: String = "",
    val results: List<Member> = emptyList(),
    val searched: Boolean = false,
    val error: String? = null,
    val listed: Boolean = true,
    /** The manager's "inactive only" filter (`members.activity`, D345): the list asks for `active=false`. */
    val inactiveOnly: Boolean = false,
    /** The cursor of the next page, or null when there is none (has_more false). */
    val nextCursor: String? = null,
    val loadingMore: Boolean = false,
    /** True while the kept rows show and the server's answer is still on its way (D470). */
    val refreshing: Boolean = false,
)

/** Port of `MembersScreen.tsx`: a trainer starts on their own trainees, every other staff role searches everyone. */
class MembersViewModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val scope: CoroutineScope,
    private val debounceMs: Long = 300,
    /** Debug timing sink (key, ms); `members.firstRows` and `members.serverRows`, from the start of [load] only. */
    private val timing: (String, Long) -> Unit = { _, _ -> },
    private val nanoTime: () -> Long = System::nanoTime,
    /** The last opening rows, in memory only (D470). */
    private val lists: MemberListCache = MemberListCache(),
) {
    private val role: ActingRole = acting.role

    private val photoMap = MemberPhotos(api, acting.branchId, role, nanoTime)

    /** The photos of the members listed so far (D471), by member id. */
    val photos: StateFlow<Map<String, PhotoRef>> get() = photoMap.photos

    private var lastExpiredRead = Long.MIN_VALUE

    /** Asks for the photos of [rows] on the app scope: a slow or failed call never holds up or breaks the list. */
    private fun askPhotos(rows: List<Member>) {
        if (rows.isEmpty()) return
        scope.launch { photoMap.ask(rows.map { it.id }) }
    }

    /**
     * A card's picture link no longer loads (it expired): the rows on screen are asked for again, at most once a minute so a
     * link that keeps failing cannot loop.
     */
    fun photoExpired() {
        val now = nanoTime()
        if (lastExpiredRead != Long.MIN_VALUE && now - lastExpiredRead < EXPIRED_COOLDOWN_NANOS) return
        lastExpiredRead = now
        photoMap.reset()
        askPhotos(_state.value.results)
    }

    private val _state = MutableStateFlow(MembersState())
    val state: StateFlow<MembersState> = _state.asStateFlow()
    private val gen = AtomicInteger()
    private val _register = MutableStateFlow<RegisterMemberModel?>(null)

    /** The open register window (plan 38), or null. It outlives the screen with this model, on the app [scope]. */
    val register: StateFlow<RegisterMemberModel?> = _register.asStateFlow()

    /** The "inactive only" filter is offered to the roles holding `members.activity` (D335, D345). */
    val mayFilterInactive: Boolean get() = acting.staff.setsActivity

    /** `members.register` (D466): receptionists and managers; a trainer, a consultant and the fitness manager do not register. */
    val mayRegister: Boolean get() = role.isStaff() && acting.staff.registersMembers

    /** Opens the register window ([mayRegister] only); an open one is kept. [activationReason] is the fixed reason text of "activate now". */
    fun openRegister(activationReason: () -> String) {
        if (!mayRegister) return
        _register.update { it ?: RegisterMemberModel(api, acting, scope, acting.staff.setsActivity, activationReason) }
    }

    fun closeRegister() {
        _register.value = null
    }

    /** Reads the trainer's own card (once) and the first page. */
    suspend fun load() {
        val mine = gen.incrementAndGet()
        val started = nanoTime()
        // A read that began before a sign-out must not be kept (the cache ignores a put from an older generation).
        val startedIn = lists.generation()
        val kept = if (opening(_state.value)) lists.get(listKey) else null
        if (kept != null) {
            // The last opening rows show at once, marked refreshing; the server's answer replaces them.
            _state.update { it.copy(listed = true, results = kept, searched = true, error = null, nextCursor = null, loadingMore = false, refreshing = true) }
            timing("members.firstRows", (nanoTime() - started) / 1_000_000)
        }
        try {
            val own = acting.ownStaffId().takeIf { role == ActingRole.trainer }
            _state.update { it.copy(ownStaffId = own) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (mine == gen.get()) _state.update { it.copy(error = errorRef(e), refreshing = false) }
            return
        }
        query(mine, started, startedIn, shownKept = kept != null)
    }

    /** The key of the kept list: this account, this branch, this acting role (D380). */
    private val listKey = MemberListKey(acting.accountId, acting.branchId, role)

    /** Only the opening query is kept: no search text, a trainer's own trainees (everyone for other roles), inactive filter off. */
    private fun opening(s: MembersState) = s.text.trim().isEmpty() && !(role == ActingRole.trainer && s.all) && !s.inactiveOnly

    /** Types [text]; the list follows [debounceMs] after the last key. A newer key supersedes this call. */
    suspend fun search(text: String) {
        val mine = gen.incrementAndGet()
        _state.update { it.copy(text = text, refreshing = false, nextCursor = null, loadingMore = false) }
        if (debounceMs > 0) delay(debounceMs)
        if (mine != gen.get()) return
        query(mine)
    }

    suspend fun setAll(on: Boolean) {
        _state.update { it.copy(all = on, refreshing = false, nextCursor = null, loadingMore = false) }
        query(gen.incrementAndGet())
    }

    suspend fun setInactiveOnly(on: Boolean) {
        if (on && !mayFilterInactive) return
        _state.update { it.copy(inactiveOnly = on, refreshing = false, nextCursor = null, loadingMore = false) }
        query(gen.incrementAndGet())
    }

    /** Appends the next page (ids already listed are skipped, a moved member can come back) with the kept cursor. Dropped when a newer query started meanwhile. */
    suspend fun loadMore() {
        val s = _state.value
        val cursor = s.nextCursor ?: return
        if (s.loadingMore) return
        val mine = gen.get()
        val trainerOnly = role == ActingRole.trainer && !s.all
        if (trainerOnly && s.ownStaffId == null) return
        _state.update { it.copy(loadingMore = true) }
        try {
            val page = api.members(acting.branchId, role, s.text.trim().ifEmpty { null }, if (trainerOnly) s.ownStaffId else null, cursor, active = if (s.inactiveOnly) false else null)
            // Belt and braces: a page of another query (text, all, inactive) is dropped even when the generation matches.
            val sameQuery = _state.value.let { n -> n.text == s.text && n.all == s.all && n.inactiveOnly == s.inactiveOnly }
            if (mine == gen.get() && sameQuery) {
                _state.update { it.copy(results = it.results + page.data.filter { m -> it.results.none { r -> r.id == m.id } }, nextCursor = page.page?.takeIf { p -> p.has_more }?.next_cursor, loadingMore = false, error = null) }
                askPhotos(page.data)
            }
        } catch (e: CancellationException) {
            if (mine == gen.get()) _state.update { it.copy(loadingMore = false) }
            throw e
        } catch (e: Exception) {
            if (mine == gen.get()) _state.update { it.copy(loadingMore = false, error = errorRef(e)) }
        }
    }

    /** Reads the list again whenever a member changes. Runs until cancelled. */
    suspend fun watch() {
        MemberChanges.events.collect { query(gen.incrementAndGet()) }
    }

    private suspend fun query(mine: Int, started: Long? = null, startedIn: Long = lists.generation(), shownKept: Boolean = false) {
        val s = _state.value
        val trainerOnly = role == ActingRole.trainer && !s.all
        if (trainerOnly && s.ownStaffId == null) {
            _state.update { it.copy(listed = false, results = emptyList(), searched = false, error = null, nextCursor = null, loadingMore = false, refreshing = false) }
            return
        }
        val term = s.text.trim().ifEmpty { null }
        try {
            val page = api.members(acting.branchId, role, term, if (trainerOnly) s.ownStaffId else null, null, active = if (s.inactiveOnly) false else null)
            if (mine == gen.get() && started != null) {
                val ms = (nanoTime() - started) / 1_000_000
                // With kept rows, firstRows was reported when they showed; the server's answer is only serverRows.
                if (!shownKept) timing("members.firstRows", ms)
                timing("members.serverRows", ms)
            }
            if (mine == gen.get()) {
                _state.update { it.copy(listed = true, results = page.data, searched = true, error = null, nextCursor = page.page?.takeIf { p -> p.has_more }?.next_cursor, loadingMore = false, refreshing = false) }
                askPhotos(page.data)
                // Only the first page of the opening query, and only while it is the query on screen, is kept (the cache drops a read begun before a sign-out).
                if (opening(s)) lists.put(listKey, page.data, startedIn)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (mine == gen.get()) {
                // A refusal (4xx other than 408 and 429) drops the kept rows; offline, timeouts and 5xx keep them.
                val refused = e is ApiProblem && e.status in 400..499 && e.status != 408 && e.status != 429
                if (refused && opening(s)) lists.remove(listKey)
                _state.update { it.copy(listed = true, results = if (refused) emptyList() else it.results, error = errorRef(e), loadingMore = false, refreshing = false) }
            }
        }
    }
}

private const val EXPIRED_COOLDOWN_NANOS = 60_000_000_000L
