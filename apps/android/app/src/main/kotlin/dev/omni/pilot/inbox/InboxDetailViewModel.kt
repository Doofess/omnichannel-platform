package dev.omni.pilot.inbox

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.staff.isStaff
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.couple
import dev.omni.pilot.api.markNotificationRead
import dev.omni.pilot.api.member
import dev.omni.pilot.api.model.Notification
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.notification
import dev.omni.pilot.onboarding.errorRef
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

sealed interface InboxDetailState {
    data object Loading : InboxDetailState

    data class Loaded(val notification: Notification) : InboxDetailState

    /** The account cannot read it (not its notification, or it no longer exists): the same answer for both. */
    data object Gone : InboxDetailState

    /** [error] is an errorRef. */
    data class Failed(val error: String) : InboxDetailState
}

/** One inbox item. Opening an unread one marks it read, once. */
class InboxDetailViewModel(
    private val api: ApiClient,
    private val branchId: String,
    private val role: ActingRole,
    private val id: String,
    /** Told when the server marked this item read (id, read_at), so the list can show it without a refresh. */
    private val onRead: (String, String) -> Unit = { _, _ -> },
) {
    private val _state = MutableStateFlow<InboxDetailState>(InboxDetailState.Loading)
    val state: StateFlow<InboxDetailState> = _state.asStateFlow()

    /** True for the member role. */
    val isMember: Boolean get() = !role.isStaff()

    private val mutex = Mutex()
    private var markAttempted = false

    /** Reads the item unless it is already shown; a failed read can be tried again by calling this again. */
    suspend fun load() = mutex.withLock {
        val shown = _state.value
        if (shown is InboxDetailState.Loaded) return@withLock markRead(shown.notification)
        if (shown == InboxDetailState.Gone) return@withLock
        _state.value = InboxDetailState.Loading
        val item = try {
            api.notification(branchId, role, id)
        } catch (e: CancellationException) {
            throw e
        } catch (e: ApiProblem) {
            _state.value = if (e.code == "NOT_FOUND") InboxDetailState.Gone else InboxDetailState.Failed(errorRef(e))
            return@withLock
        } catch (e: Exception) {
            _state.value = InboxDetailState.Failed(errorRef(e))
            return@withLock
        }
        _state.value = InboxDetailState.Loaded(item)
        markRead(item)
    }

    /**
     * The member page a staff notice leads to: the member id of a `member` target, or the first partner of a `couple`
     * target, or the second partner when the first one's card is hidden (D500: its number moved to staff, so the page
     * would answer NOT_FOUND). Null for other targets and when the couple cannot be read.
     */
    suspend fun memberTarget(): String? {
        val target = (state.value as? InboxDetailState.Loaded)?.notification?.target ?: return null
        return when (target.kind) {
            "member" -> target.id
            "couple" -> {
                val couple = try {
                    api.couple(branchId, role, target.id)
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    return null
                }
                val first = couple.member_a.member_id
                try {
                    api.member(branchId, role, first)
                    first
                } catch (e: CancellationException) {
                    throw e
                } catch (e: ApiProblem) {
                    if (e.code == "NOT_FOUND") couple.member_b.member_id else first
                } catch (_: Exception) {
                    first
                }
            }
            else -> null
        }
    }

    /** One attempt per item; a call cut off by the screen leaving does not count, so the next open tries again. */
    private suspend fun markRead(item: Notification) {
        if (item.read_at != null || markAttempted) return
        markAttempted = true
        try {
            val read = api.markNotificationRead(branchId, role, id, Mutation(newIdempotencyKey()))
            _state.value = InboxDetailState.Loaded(item.copy(read_at = read.read_at))
            onRead(id, read.read_at)
        } catch (e: CancellationException) {
            markAttempted = false
            throw e
        } catch (_: Exception) {
            // Still unread on the server; the list shows it as unread until the next open.
        }
    }
}
