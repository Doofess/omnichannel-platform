package dev.omni.pilot.appointments.member

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.AppointmentQuery
import dev.omni.pilot.api.appointments
import dev.omni.pilot.api.appointmentsInRange
import dev.omni.pilot.api.member
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.publicBranch
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.onboarding.errorRef
import java.time.LocalDate
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

const val MEMBER_LIST_PAGE_SIZE = 50

/** The List view: [view] is `upcoming` or `history`. [error] is an errorRef; the rows shown so far stay. */
data class ListState(
    val view: String = "upcoming",
    val items: List<Appointment> = emptyList(),
    val hasMore: Boolean = false,
    /** False until the first read of this view has finished, so "nothing here" is not shown while it is still out. */
    val loaded: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
)

/**
 * [range] is what the Day, Week and Month views show: the member's own confirmed appointments in the period last asked
 * for (never free time, D239). [member] is the member's own record; [branchWhatsapp] is set only for a bookable member
 * with no trainer and only when the branch link starts with `https://`.
 */
data class MemberAppointmentsState(
    val list: ListState = ListState(),
    val member: Member? = null,
    val trainerName: String? = null,
    val branchWhatsapp: String? = null,
    val range: List<Appointment> = emptyList(),
    val rangeLoaded: Boolean = false,
    val rangeError: String? = null,
)

/**
 * The name on the member's Book button: the assigned trainer, only while the member can book (D098, D102). Null means no
 * button. The appointments page and Home's "Book with" card (S22) both read it.
 */
fun Member.bookingTrainerName(): String? = if (bookable) assigned_trainer?.display_name else null

/** A member's own appointments at one branch: the list in two views, and any period for the calendar views. */
class MemberAppointmentsViewModel(
    private val api: ApiClient,
    private val acting: ActingContext,
) {
    private val _state = MutableStateFlow(MemberAppointmentsState())
    val state: StateFlow<MemberAppointmentsState> = _state.asStateFlow()

    private val mutex = Mutex()
    private var nextCursor: String? = null
    private var lastRange: Pair<LocalDate, LocalDate>? = null

    /** Shows [view] (`upcoming` or `history`) from its first page. */
    suspend fun setList(view: String) = mutex.withLock {
        _state.update { it.copy(list = ListState(view = view)) }
        nextCursor = null
        readList(cursor = null)
    }

    /** Reads the list again from its first page, and the member's header, and the period on show. */
    suspend fun refresh() = mutex.withLock {
        readList(cursor = null)
        readMember()
        lastRange?.let { (from, to) -> readRange(from, to, clear = false) }
    }

    /** Appends the next page of the list, when there is one. */
    suspend fun loadMore() = mutex.withLock {
        val cursor = nextCursor
        if (_state.value.list.hasMore && cursor != null) readList(cursor)
    }

    /** Loads the member's confirmed appointments from [from] to [to], both days included. */
    suspend fun range(from: LocalDate, to: LocalDate) = mutex.withLock {
        val same = lastRange == (from to to)
        lastRange = from to to
        readRange(from, to, clear = !same)
    }

    /** Keeps the screen current: every appointment write, from any screen, refreshes it. Runs until cancelled. */
    suspend fun watch() {
        AppointmentChanges.events.collect { refresh() }
    }

    private suspend fun readList(cursor: String?) {
        val view = _state.value.list.view
        _state.update { it.copy(list = it.list.copy(busy = true)) }
        try {
            val page = api.appointments(
                acting.branchId, acting.role,
                AppointmentQuery(view = view, limit = MEMBER_LIST_PAGE_SIZE, cursor = cursor),
            )
            nextCursor = page.page?.next_cursor
            _state.update { s ->
                if (s.list.view != view) return@update s
                val items = if (cursor == null) page.data else s.list.items + page.data.filter { n -> s.list.items.none { it.id == n.id } }
                s.copy(list = s.list.copy(items = items, hasMore = page.page?.has_more == true, loaded = true, error = null))
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(list = it.list.copy(error = errorRef(e))) }
        } finally {
            _state.update { it.copy(list = it.list.copy(busy = false)) }
        }
    }

    /** The header (workouts left, trainer, the branch link) is best effort: a failure keeps what was shown. */
    private suspend fun readMember() {
        val id = acting.memberId ?: return
        val member = try {
            api.member(acting.branchId, acting.role, id)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            return
        }
        val trainer = member.assigned_trainer
        val needsBranch = member.bookable && trainer == null
        val link = if (needsBranch) {
            try {
                api.publicBranch(acting.branchId).whatsapp_url?.takeIf { it.startsWith("https://") }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
        } else {
            null
        }
        _state.update { it.copy(member = member, trainerName = trainer?.display_name, branchWhatsapp = link) }
    }

    private suspend fun readRange(from: LocalDate, to: LocalDate, clear: Boolean) {
        if (clear) _state.update { it.copy(range = emptyList(), rangeLoaded = false, rangeError = null) }
        try {
            // One request covers at most 744 hours: a long month goes in two and is joined here.
            val parts = JerusalemTime.capRange(JerusalemTime.rangeOf(from, to))
                .map { r -> api.appointmentsInRange(acting.branchId, acting.role, r.from, r.to) }
            val joined = parts.flatten().associateBy { it.id }.values
                .sortedWith(compareBy<Appointment> { java.time.Instant.parse(it.starts_at) }.thenBy { it.id })
            _state.update { it.copy(range = joined, rangeLoaded = true, rangeError = null) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(rangeError = errorRef(e)) }
        }
    }
}
