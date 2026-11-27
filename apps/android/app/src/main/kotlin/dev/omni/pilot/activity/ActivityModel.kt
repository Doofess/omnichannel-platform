package dev.omni.pilot.activity

import dev.omni.pilot.api.ActivityQuery
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.activity
import dev.omni.pilot.api.markNotificationRead
import dev.omni.pilot.api.model.ActivityItem
import dev.omni.pilot.api.model.ActivityItemType
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.requests.DecideMode
import dev.omni.pilot.requests.DecideModel
import dev.omni.pilot.requests.RequestChanges
import dev.omni.pilot.requests.mayDecide
import java.time.Instant
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

const val ACTIVITY_PAGE_SIZE = 30

/** The API's largest page, which a reload asks for when it re-reads a longer list. */
const val ACTIVITY_MAX_PAGE_SIZE = 100

/** The chips above the list; [wire] is the API's `filter` value. */
enum class ActivityFilter(val wire: String) { All("all"), Unread("unread"), Requests("requests") }

/**
 * What the Activity list shows for one [filter]. [error] is an errorRef of the last failed read; the rows shown stay.
 * [loaded] is false until the first read of this filter has finished, so "nothing here" is not shown while it is out.
 */
data class ActivityState(
    val items: List<ActivityItem> = emptyList(),
    val filter: ActivityFilter = ActivityFilter.All,
    val hasMore: Boolean = false,
    val loaded: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
)

/**
 * The Activity list of one acting role at one branch (S17, S34): notices and credit requests as one feed, newest first, a page at
 * a time by cursor, for the chosen filter. Reads are serialised. [count] is the badge's count, read again after [open],
 * [markRead] (by the caller) and every decision, which is announced on [RequestChanges] and heard by [watch]. [clock] is the
 * injected "now" that request ages are counted against.
 */
class ActivityModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val count: ActivityCount,
    private val clock: () -> Instant,
) {
    private val _state = MutableStateFlow(ActivityState())
    val state: StateFlow<ActivityState> = _state.asStateFlow()

    private val mutex = Mutex()
    private var nextCursor: String? = null

    /** Notices marked read from here: a response read before that mark must not show them unread again. */
    private val readHere = java.util.concurrent.ConcurrentHashMap<String, String>()

    /** Whether this role has requests to show at all, so the Requests chip is offered (by permission, never by role name). */
    val sees: Boolean get() = acting.powers.sees
    val powers get() = acting.powers
    val staffId: String? get() = acting.staffId
    val role get() = acting.role

    /** The instant ages and day headings are counted against. */
    fun now(): Instant = clock()

    /**
     * Reads the chosen filter again from the newest row and replaces the list with what the server lists now, as deep as the list
     * was loaded: the page limit is the rows held (30 to 100) and pages follow until one ends at or below the oldest held row.
     * Nothing is applied when any page fails. True when the rows arrived.
     */
    suspend fun refresh(): Boolean = mutex.withLock { reread(_state.value.filter) }

    /** Appends the next older page, when there is one. */
    suspend fun loadMore() {
        mutex.withLock {
            val cursor = nextCursor
            if (_state.value.hasMore && cursor != null) read(cursor, _state.value.filter)
        }
    }

    /** Shows [filter]: the rows of the old one go at once, the new one is read from the newest page (no cursor). */
    suspend fun setFilter(filter: ActivityFilter) {
        if (_state.value.filter == filter) return
        _state.update { it.copy(filter = filter, items = emptyList(), hasMore = false, loaded = false, error = null) }
        mutex.withLock {
            nextCursor = null
            read(cursor = null, filter = filter)
        }
    }

    /**
     * Opens [item]. A request marks each of its unread notices read first (they fold into the row), then the count is read
     * again. A notice is marked read by its own page, which tells [markRead].
     */
    suspend fun open(item: ActivityItem) {
        if (item.type == ActivityItemType.request && item.notice_ids.isNotEmpty()) {
            for (id in item.notice_ids) {
                try {
                    val read = api.markNotificationRead(acting.branchId, acting.role, id, Mutation(newIdempotencyKey()))
                    readHere[id] = read.read_at
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    // Still unread on the server; the row keeps its marker until the next open.
                }
            }
            _state.update { s -> s.copy(items = s.items.map { applyReads(it) }) }
        }
        count.refresh()
    }

    /** Shows the notice [id] as read now (its page marked it); the next refresh brings the server's own copy. */
    fun markRead(id: String, readAt: String) {
        readHere[id] = readAt
        _state.update { s -> s.copy(items = s.items.map { applyReads(it) }) }
    }

    /** The decision window for the request [id] in [mode]; it reads the row from this list on every press. */
    fun decide(mode: DecideMode, id: String, scope: CoroutineScope): DecideModel =
        DecideModel(api, acting, scope, mode, { current(id) }, { reload() }, today = JerusalemTime.today(clock()))

    /** The request with [id] among the rows as last read. */
    fun current(id: String) = _state.value.items.firstOrNull { it.type == ActivityItemType.request && it.id == id }?.request

    /** Every decision, from any screen, reads the list and the count again. Runs until cancelled. */
    suspend fun watch() {
        RequestChanges.events.collect { reload() }
    }

    /** Reads the list again (as [refresh] does) and the count: when the tab is shown, on a pull down, and after any decision. */
    suspend fun reload(): Boolean {
        val fresh = refresh()
        count.refresh()
        return fresh
    }

    /** [item] with what was marked read from here applied: a notice shows read, a request loses those unread notices. */
    private fun applyReads(item: ActivityItem): ActivityItem {
        if (readHere.isEmpty()) return item
        return when (item.type) {
            ActivityItemType.notice -> {
                val n = item.notice
                val at = readHere[item.id]
                if (n != null && n.read_at == null && at != null) item.copy(notice = n.copy(read_at = at), attention = false) else item
            }
            ActivityItemType.request -> {
                val left = item.notice_ids.filter { !readHere.containsKey(it) }
                if (left.size == item.notice_ids.size) {
                    item
                } else {
                    val r = item.request
                    val decidable = r != null && mayDecide(r, acting.powers, acting.staffId)
                    item.copy(notice_ids = left, attention = decidable || left.isNotEmpty())
                }
            }
        }
    }

    /** Whether [a] is newer than [b] in the feed's order: by time at microsecond precision (the API sends `...:SS.ffffffZ`, which `Instant` keeps whole), then by id. */
    private fun newer(a: ActivityItem, b: ActivityItem): Boolean {
        val x = Instant.parse(a.at)
        val y = Instant.parse(b.at)
        return x > y || (x == y && a.id > b.id)
    }

    /**
     * A plain reload: reads from the newest row with a page limit of the rows held (30 to 100), and goes on with the next page
     * while the API has more and the last row read is newer than the oldest held row, for at most ceil(held / limit) + 1 requests.
     * The rows read then replace the list, and the cursor is the last page's. If a request fails, nothing is applied. An answer for
     * a filter that is no longer the chosen one is dropped. True when the rows arrived.
     */
    private suspend fun reread(filter: ActivityFilter): Boolean {
        _state.update { it.copy(busy = true) }
        try {
            val held = _state.value.items
            val oldest = held.lastOrNull()
            val limit = held.size.coerceIn(ACTIVITY_PAGE_SIZE, ACTIVITY_MAX_PAGE_SIZE)
            val cap = (held.size + limit - 1) / limit + 1
            val rows = mutableListOf<ActivityItem>()
            var cursor: String? = null
            var requests = 0
            var more: Boolean
            var next: String?
            while (true) {
                val page = api.activity(acting.branchId, acting.role, ActivityQuery(filter = filter.wire, cursor = cursor, limit = limit))
                if (_state.value.filter != filter) return false
                requests++
                rows += page.data
                more = page.page?.has_more == true
                next = page.page?.next_cursor
                val last = rows.lastOrNull()
                if (!more || next == null || requests >= cap || oldest == null || last == null || !newer(last, oldest)) break
                cursor = next
            }
            val fresh = rows.map(::applyReads).distinctBy { it.type to it.id }
            nextCursor = next
            _state.update { s -> s.copy(items = fresh, hasMore = more, loaded = true, error = null) }
            return true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = errorRef(e)) }
            return false
        } finally {
            _state.update { it.copy(busy = false) }
        }
    }

    /** Reads one page of [filter] after [cursor] (the newest page for none, which replaces the list); true when it arrived. An answer for a filter that is no longer the chosen one is dropped. */
    private suspend fun read(cursor: String?, filter: ActivityFilter): Boolean {
        _state.update { it.copy(busy = true) }
        try {
            val page = api.activity(acting.branchId, acting.role, ActivityQuery(filter = filter.wire, cursor = cursor, limit = ACTIVITY_PAGE_SIZE))
            if (_state.value.filter != filter) return false
            val more = page.page?.has_more == true
            val next = page.page?.next_cursor
            val fresh = page.data.map(::applyReads)
            nextCursor = next
            if (cursor == null) {
                _state.update { s -> s.copy(items = fresh, hasMore = more, loaded = true, error = null) }
            } else {
                _state.update { s ->
                    s.copy(items = s.items + fresh.filter { n -> s.items.none { it.id == n.id } }, hasMore = more, loaded = true, error = null)
                }
            }
            return true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = errorRef(e)) }
            return false
        } finally {
            _state.update { it.copy(busy = false) }
        }
    }
}
