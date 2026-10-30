package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.members
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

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
)

/** Port of `MembersScreen.tsx`: a trainer starts on their own trainees, every other staff role searches everyone. */
class MembersViewModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val debounceMs: Long = 300,
) {
    private val role: ActingRole = acting.role
    private val _state = MutableStateFlow(MembersState())
    val state: StateFlow<MembersState> = _state.asStateFlow()
    private val gen = AtomicInteger()

    /** Reads the trainer's own card (once) and the first page. */
    suspend fun load() {
        val mine = gen.incrementAndGet()
        try {
            val own = acting.ownStaffId().takeIf { role == ActingRole.trainer }
            _state.update { it.copy(ownStaffId = own) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (mine == gen.get()) _state.update { it.copy(error = errorRef(e)) }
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

    suspend fun setAll(on: Boolean) {
        _state.update { it.copy(all = on) }
        query(gen.incrementAndGet())
    }

    /** Reads the list again whenever a member changes. Runs until cancelled. */
    suspend fun watch() {
        MemberChanges.events.collect { query(gen.incrementAndGet()) }
    }

    private suspend fun query(mine: Int) {
        val s = _state.value
        val trainerOnly = role == ActingRole.trainer && !s.all
        if (trainerOnly && s.ownStaffId == null) {
            _state.update { it.copy(listed = false, results = emptyList(), searched = false, error = null) }
            return
        }
        val term = s.text.trim().ifEmpty { null }
        try {
            val page = api.members(acting.branchId, role, term, if (trainerOnly) s.ownStaffId else null, null)
            if (mine == gen.get()) _state.update { it.copy(listed = true, results = page.data, searched = true, error = null) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (mine == gen.get()) _state.update { it.copy(listed = true, error = errorRef(e)) }
        }
    }
}
