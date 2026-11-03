package dev.omni.pilot.members

import androidx.compose.runtime.Composable
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.members
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** What the partner picker shows: the typed [text], the [results], whether a read finished, and [error] (an errorRef). */
data class PartnerSearchState(
    val text: String = "",
    val results: List<Member> = emptyList(),
    val searched: Boolean = false,
    val error: String? = null,
)

/**
 * The partner search shared by the link screen and the couples sale (D224): the list is narrowed to one trainer's members,
 * and the list follows [debounceMs] after the last key. The newest read wins; an older answer is dropped.
 */
class PartnerSearch(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val debounceMs: Long = 300,
) {
    private val _state = MutableStateFlow(PartnerSearchState())
    val state: StateFlow<PartnerSearchState> = _state.asStateFlow()
    private val gen = AtomicInteger()

    /** Reads the first page for [trainerId] with whatever is typed. */
    suspend fun first(trainerId: String) {
        query(gen.incrementAndGet(), trainerId)
    }

    /** Types [text]; the list follows [debounceMs] after the last key. A newer key supersedes this call. */
    suspend fun search(text: String, trainerId: String) {
        val mine = gen.incrementAndGet()
        _state.update { it.copy(text = text) }
        if (debounceMs > 0) delay(debounceMs)
        if (mine != gen.get()) return
        query(mine, trainerId)
    }

    private suspend fun query(mine: Int, trainerId: String) {
        try {
            val page = api.members(acting.branchId, acting.role, _state.value.text.trim().ifEmpty { null }, trainerId, null)
            if (mine == gen.get()) _state.update { it.copy(results = page.data, searched = true, error = null) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (mine == gen.get()) _state.update { it.copy(error = errorRef(e)) }
        }
    }
}

/**
 * Why [candidate] cannot be the partner of [member], in the words shown under the row: the member themself, a member
 * already in a couple, an inactive member (D098). Null when they can be picked.
 */
@Composable
fun partnerBlockReason(candidate: Member, member: Member): String? = when {
    candidate.id == member.id -> about(candidate, K.PARTNER_SELF)
    candidate.couple_id != null -> about(candidate, K.PARTNER_LINKED)
    !candidate.bookable -> str(K.APPOINTMENTS_MEMBER_INACTIVE)
    else -> null
}
