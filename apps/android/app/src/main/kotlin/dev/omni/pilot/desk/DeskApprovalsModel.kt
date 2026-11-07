package dev.omni.pilot.desk

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.deskRequests
import dev.omni.pilot.api.model.DeskRequestItem
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.Strings
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** The open desk requests from the last good read. [error] is an errorRef; the rows shown stay. */
data class DeskApprovalsState(
    val items: List<DeskRequestItem> = emptyList(),
    val loaded: Boolean = false,
    val error: String? = null,
)

/**
 * The desk-approval list (port of the desktop `DeskApprovals`, D201, D203, D378): the people waiting at reception for a
 * receptionist or manager, read for the acting role (the server checks `members.desk_verify`). Reads never overlap: a read
 * asked for while another runs waits for it, so the last answer shown is the newest.
 */
class DeskApprovalsModel(
    private val api: ApiClient,
    private val acting: ActingContext,
) {
    private val _state = MutableStateFlow(DeskApprovalsState())
    val state: StateFlow<DeskApprovalsState> = _state.asStateFlow()

    private val mutex = Mutex()

    /** The first read of the list. */
    suspend fun load() = reload()

    /** Reads the list again (on return to the screen and after every decision). A failed read keeps the rows and sets the error. */
    suspend fun reload() {
        mutex.withLock {
            try {
                val items = api.deskRequests(acting.branchId, acting.role).items
                _state.update { it.copy(items = items, loaded = true, error = null) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.update { it.copy(error = errorRef(e)) }
            }
        }
    }

    /** The window that approves or declines [item]; a decision, or a stale answer, reads the list again. */
    fun decide(item: DeskRequestItem, choice: DeskChoice): DeskDecisionModel =
        DeskDecisionModel(api, acting, item, choice, onChanged = { reload() })
}

/**
 * Who the request is for (the desktop's `nameOf`): the member's and the staff member's names joined with " / " when they
 * differ, "name not set" for a blank one, and "no member or staff with this phone" when there is neither.
 */
fun deskName(item: DeskRequestItem, ctx: StringContext): String {
    fun named(n: String) = n.trim().ifEmpty { Strings.t(K.DESK_NO_NAME, ctx) }
    val member = item.member
    val staff = item.staff
    if (member != null && staff != null && member.display_name != staff.display_name) {
        return "${named(member.display_name)} / ${named(staff.display_name)}"
    }
    val one = member?.display_name ?: staff?.display_name
    return if (one != null) named(one) else Strings.t(K.DESK_NO_MATCH, ctx)
}
