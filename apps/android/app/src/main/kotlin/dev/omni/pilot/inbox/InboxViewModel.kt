package dev.omni.pilot.inbox

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.InboxQuery
import dev.omni.pilot.api.model.Notification
import dev.omni.pilot.api.notifications
import dev.omni.pilot.onboarding.errorRef
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

const val INBOX_PAGE_SIZE = 30

/** [error] is an errorRef of the last failed read; the list shown so far stays. */
data class InboxState(
    val items: List<Notification> = emptyList(),
    val hasMore: Boolean = false,
    /** False until the first read has finished, so "nothing here" is not shown while it is still out. */
    val loaded: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
) {
    val unreadCount: Int get() = items.count { it.read_at == null }
}

/** The inbox list of one role at one branch: the newest page, then older pages by cursor. Calls are serialised. */
class InboxViewModel(
    private val api: ApiClient,
    private val branchId: String,
    private val role: ActingRole,
) {
    private val _state = MutableStateFlow(InboxState())
    val state: StateFlow<InboxState> = _state.asStateFlow()

    private val mutex = Mutex()
    private var nextCursor: String? = null

    /** Items marked read from here: a response read before that mark must not show them unread again. */
    private val readHere = java.util.concurrent.ConcurrentHashMap<String, String>()

    /** Reads the newest page and replaces the list. */
    suspend fun refresh() = mutex.withLock { read(cursor = null) }

    /** Appends the next older page, when there is one. */
    suspend fun loadMore() = mutex.withLock {
        val cursor = nextCursor
        if (_state.value.hasMore && cursor != null) read(cursor)
    }

    /** Shows [id] as read now; the next refresh brings the server's own copy. */
    fun markRead(id: String, readAt: String) {
        readHere[id] = readAt
        _state.update { s -> s.copy(items = s.items.map { if (it.id == id && it.read_at == null) it.copy(read_at = readAt) else it }) }
    }

    private suspend fun read(cursor: String?) {
        _state.update { it.copy(busy = true) }
        try {
            val page = api.notifications(branchId, role, InboxQuery(limit = INBOX_PAGE_SIZE, cursor = cursor))
            nextCursor = page.page?.next_cursor
            _state.update { s ->
                val fresh = page.data.map { n -> readHere[n.id]?.let { at -> if (n.read_at == null) n.copy(read_at = at) else n } ?: n }
                val items = if (cursor == null) fresh else s.items + fresh.filter { n -> s.items.none { it.id == n.id } }
                s.copy(items = items, hasMore = page.page?.has_more == true, loaded = true, error = null)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = errorRef(e)) }
        } finally {
            _state.update { it.copy(busy = false) }
        }
    }
}
