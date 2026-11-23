package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.appointmentTypes
import dev.omni.pilot.api.changeSeries
import dev.omni.pilot.api.createSeries
import dev.omni.pilot.api.member
import dev.omni.pilot.api.model.AppointmentType
import dev.omni.pilot.api.model.AppointmentTypeKind
import dev.omni.pilot.api.model.ChangeSeriesBody
import dev.omni.pilot.api.model.CreateSeriesBody
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.ProviderProviderProfileKind
import dev.omni.pilot.api.model.SeriesBookedFuture
import dev.omni.pilot.api.model.SeriesWriteResult
import dev.omni.pilot.api.model.StandingSeries
import dev.omni.pilot.api.model.StandingSeriesState
import dev.omni.pilot.api.model.StandingSlotBody
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.providers
import dev.omni.pilot.api.standingSeries
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.TypeBlock
import dev.omni.pilot.appointments.memberTypeOptions
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.ui.ConfirmedWrite
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** One slot of the form: a weekday (0 is Sunday), a start time on the grid and a length; null until chosen. */
data class SlotRow(val weekday: Int?, val time: String?, val minutes: Int?)

/**
 * What the series form shows. [allowed] is null until the access is known; [types] are the types offered for a new series
 * and [chosenType] the one in use (the series' own type for an edit). [waiting] holds an edit until the stored series is
 * read. [error] and [loadError] are errorRefs. [focusTick] grows each time a press found the reason missing.
 */
data class SeriesFormState(
    val member: Member? = null,
    val allowed: Boolean? = null,
    val managerReason: Boolean = false,
    val types: List<AppointmentType> = emptyList(),
    val chosenType: AppointmentType? = null,
    val typeId: String? = null,
    /** Couples types of a new series that cannot be chosen, with the reason (D410, D472); empty for a series being changed. */
    val blocked: Map<String, TypeBlock> = emptyMap(),
    val rows: List<SlotRow> = listOf(SlotRow(null, null, null)),
    val booked: String = "keep",
    val reason: String = "",
    val rowsError: Boolean = false,
    val reasonError: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val loadError: String? = null,
    val result: SeriesWriteResult? = null,
    val waiting: Boolean = false,
    val focusTick: Int = 0,
    val existing: StandingSeries? = null,
    val hasProfile: Boolean = false,
) {
    /** The length of [row]: its own, or the type's default clamped. */
    fun minutesOf(row: SlotRow): Int = row.minutes ?: Standing.clampMinutes(chosenType?.default_duration_minutes ?: 60)

    /** Whether a save can be sent: a type, the trainer's profile and (for an edit) the stored series. */
    fun ready(editing: Boolean): Boolean = chosenType != null && hasProfile && (!editing || existing != null)

    val complete: Boolean get() = rows.isNotEmpty() && rows.all { it.weekday != null && it.time != null }
}

private const val MAX_SLOTS = 14
private const val REASON_CHARS = 500

/**
 * What one send holds: the member, the trainer profile, and either the change of the stored series ([existing] is its id)
 * or the new series. Its version is the one read at the press.
 */
private class SeriesWrite(
    val member: Member,
    val profileId: String,
    val existingId: String?,
    val change: ChangeSeriesBody?,
    val create: CreateSeriesBody?,
)

/**
 * Adding or editing a member's standing weekly times (port of `SeriesForm.tsx`, D188-D191, D219): a type, 1 to 14 slots on
 * the 30-minute grid, what happens to booked sessions (edit only) and a reason (a manager must give one). [load] reads
 * the member, the access, the trainer's profile, the types and (for an edit) the stored series; an edit is [waiting]
 * until then and every input is ignored, so an early tap cannot be overwritten by the stored slots.
 *
 * One save is one intent ([ConfirmedWrite]): its key is made when the form opens and renewed by every edit and by any answer
 * from the server; only a dropped connection keeps it, with the same body, so the retry is the same intent. A new series
 * sends no expected version: the database refuses a second identical active series. After a `VERSION_CONFLICT` the series
 * is read again and the rows stay; once that read found it the next press sends the new version, until then a press only
 * tries the read again.
 */
class SeriesFormViewModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    private val memberId: String,
    private val seriesId: String?,
    newKey: () -> String = ::newIdempotencyKey,
) {
    private val role: ActingRole = acting.role

    /** True when this form edits a stored series (and so waits for it). */
    val editing: Boolean = seriesId != null
    private val _state = MutableStateFlow(SeriesFormState(managerReason = acting.staff.managesAvailability, waiting = seriesId != null))
    val state: StateFlow<SeriesFormState> = _state.asStateFlow()

    private val write = ConfirmedWrite(
        scope,
        prepare = ::prepare,
        send = { w, key -> send(w, key) },
        onSuccess = { w ->
            _state.value.result?.let {
                Standing.announce(listOfNotNull(w.member.id, w.member.partner?.member_id, it.series.partner_member_id), it.series.id, it)
            }
        },
        onError = { e -> _state.update { it.copy(error = errorRef(e)) } },
        reload = ::refreshSeries,
        onBusy = { busy -> _state.update { if (busy) it.copy(busy = true, error = null) else it.copy(busy = false) } },
        newKey = newKey,
    )

    /** Checks the form and starts the save on the app scope, so the write is announced even if the screen has gone. */
    fun submit() = write.submit()

    // Written by [load] on main, read by a save on the app scope.
    @Volatile private var profileId: String? = null
    @Volatile private var allTypes: List<AppointmentType> = emptyList()
    @Volatile private var seeded = false

    /** Reads everything the form needs. A failure shows [SeriesFormState.loadError]; the next [load] tries again. */
    suspend fun load() {
        try {
            val member = api.member(acting.branchId, role, memberId)
            val own = acting.ownStaffId()
            val gates = memberGates(role, member, own, acting.staff, acting.mayCouples, acting.powers, acting.memberId)
            if (!gates.canStand) {
                _state.update { it.copy(member = member, allowed = false, waiting = false, loadError = null) }
                return
            }
            val trainerId = member.assigned_trainer?.staff_id
            profileId = api.providers(acting.branchId, role, kind = "trainer")
                .firstOrNull { it.id == trainerId }
                ?.provider_profiles?.firstOrNull { it.kind == ProviderProviderProfileKind.TRAINER && it.enabled }?.id
            allTypes = api.appointmentTypes(acting.branchId, role)
            val list = profileId?.let { api.standingSeries(acting.branchId, role, it) }.orEmpty()
            val existing = seriesId?.let { id -> list.firstOrNull { it.id == id && it.state != StandingSeriesState.STOPPED } }
            _state.update { s ->
                val rows = if (existing != null && !seeded) existing.slots.map { SlotRow(it.weekday, it.local_time, it.duration_minutes) } else s.rows
                seeded = seeded || existing != null
                derive(s.copy(member = member, allowed = true, existing = existing, hasProfile = profileId != null, rows = rows, waiting = false, loadError = null), member)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(waiting = false, loadError = errorRef(e)) }
        }
    }

    /** Types offered for a new series (D219: trainer sessions, plus couples sessions for a linked member) and the one in use. */
    private fun derive(s: SeriesFormState, member: Member): SeriesFormState {
        val offered = allTypes.filter {
            it.enabled && (it.kind == AppointmentTypeKind.TRAINER_SESSION || (it.kind == AppointmentTypeKind.COUPLES_SESSION && member.couple_id != null))
        }
        // Only the couples block applies here (D410); a series being changed keeps its fixed type.
        val blocked = if (s.existing != null) emptyMap() else memberTypeOptions(offered, member)
            .filter { it.block != null && it.type.kind == AppointmentTypeKind.COUPLES_SESSION }.associate { it.type.id to it.block!! }
        val open = offered.filter { it.id !in blocked }
        val chosenId = s.existing?.appointment_type_id ?: s.typeId?.takeIf { id -> open.any { it.id == id } } ?: open.firstOrNull()?.id ?: offered.firstOrNull()?.id
        return s.copy(types = offered, blocked = blocked, chosenType = allTypes.firstOrNull { it.id == chosenId })
    }

    /** True while an input must be ignored: an edit before its stored series is read. */
    private val locked: Boolean get() = _state.value.waiting

    private fun edit(change: (SeriesFormState) -> SeriesFormState) {
        if (locked) return
        _state.update { s ->
            val next = change(s)
            next.copy(rowsError = next.rowsError && !next.complete)
        }
        write.inputsChanged()
    }

    private fun patch(i: Int, change: (SlotRow) -> SlotRow) = edit { s ->
        if (i !in s.rows.indices) s else s.copy(rows = s.rows.mapIndexed { k, r -> if (k == i) change(r) else r })
    }

    fun setType(id: String) = edit { s -> s.member?.let { derive(s.copy(typeId = id), it) } ?: s }

    fun setWeekday(i: Int, d: Int) = patch(i) { it.copy(weekday = d) }

    fun setTime(i: Int, t: String) = patch(i) { it.copy(time = t) }

    /** Moves the length of row [i] by [delta] minutes, inside 15..240 in steps of 15. */
    fun stepMinutes(i: Int, delta: Int) = edit { s ->
        if (i !in s.rows.indices) s
        else s.copy(rows = s.rows.mapIndexed { k, r -> if (k == i) r.copy(minutes = Standing.clampMinutes(s.minutesOf(r) + delta)) else r })
    }

    fun addRow() = edit { s -> if (s.rows.size >= MAX_SLOTS) s else s.copy(rows = s.rows + SlotRow(null, null, null)) }

    fun removeRow(i: Int) = edit { s -> if (s.rows.size <= 1 || i !in s.rows.indices) s else s.copy(rows = s.rows.filterIndexed { k, _ -> k != i }) }

    fun setBooked(value: String) = edit { it.copy(booked = value) }

    fun setReason(text: String) = edit {
        val next = text.take(REASON_CHARS)
        it.copy(reason = next, reasonError = if (next.isNotBlank()) false else it.reasonError)
    }

    /** Saves. True once the server has written it. An incomplete row or a missing manager reason sends nothing. */
    suspend fun save(): Boolean = write.confirm()

    /** Whether the reason is needed for [s]: a role with availability.manage_any always, and a cancel of booked sessions without the no-charge permission (D311). */
    fun needsReason(s: SeriesFormState = _state.value): Boolean =
        acting.staff.managesAvailability || (seriesId != null && s.booked == "cancel" && !acting.noChargeCancel)

    /** The write to send, or null when the form is not ready or a row or the manager's reason is missing. */
    private fun prepare(): SeriesWrite? {
        val s = _state.value
        val member = s.member ?: return null
        val profile = profileId ?: return null
        val typeId = s.chosenType?.id ?: return null
        if (s.allowed != true || s.waiting) return null
        if (seriesId != null && s.existing == null) return null
        if (!s.complete) {
            _state.update { it.copy(rowsError = true, focusTick = it.focusTick + 1) }
            return null
        }
        val reason = s.reason.trim()
        // A role with availability.manage_any always (the server's reasonOf); and cancelling booked sessions without the no-charge permission files requests, which need one (D311).
        if (needsReason(s) && reason.isEmpty()) {
            _state.update { it.copy(reasonError = true, focusTick = it.focusTick + 1) }
            return null
        }
        val slots = s.rows.map { StandingSlotBody(weekday = it.weekday!!, local_time = it.time!!, duration_minutes = s.minutesOf(it)) }
        val existing = s.existing
        return if (existing != null) {
            val body = ChangeSeriesBody(
                expected_version = existing.version, slots = slots,
                booked_future = if (s.booked == "cancel") SeriesBookedFuture.cancel else SeriesBookedFuture.keep,
                reason = reason.ifEmpty { null },
            )
            SeriesWrite(member, profile, existing.id, body, null)
        } else {
            val body = CreateSeriesBody(member_id = member.id, appointment_type_id = typeId, slots = slots, reason = reason.ifEmpty { null })
            SeriesWrite(member, profile, null, null, body)
        }
    }

    private suspend fun send(w: SeriesWrite, key: String) {
        val result = if (w.existingId != null && w.change != null) {
            api.changeSeries(acting.branchId, role, w.profileId, w.existingId, w.change, Mutation(key))
        } else {
            api.createSeries(acting.branchId, role, w.profileId, w.create!!, Mutation(key))
        }
        _state.update { it.copy(result = result) }
    }

    /**
     * Reads the series list again after a conflict so the next press sends the new version; the rows stay as typed. True when
     * the series (for an edit) was found in a fresh list; a failed read, or a series no longer listed, is false.
     */
    private suspend fun refreshSeries(): Boolean {
        val profile = profileId ?: return false
        try {
            val list = api.standingSeries(acting.branchId, role, profile)
            if (seriesId == null) return true
            val existing = list.firstOrNull { it.id == seriesId && it.state != StandingSeriesState.STOPPED }
            if (existing == null) {
                // Stopped or removed elsewhere: the form says so (STANDING_GONE) instead of a generic read error.
                _state.update { it.copy(existing = null) }
                return false
            }
            _state.update { s -> s.member?.let { derive(s.copy(existing = existing), it) } ?: s }
            return true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            return false
        }
    }
}
