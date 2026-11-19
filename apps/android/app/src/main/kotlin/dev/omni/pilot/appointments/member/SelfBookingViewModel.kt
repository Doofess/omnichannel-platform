package dev.omni.pilot.appointments.member

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.AvailabilityQuery
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.answerMayBeLost
import dev.omni.pilot.api.appointmentTypes
import dev.omni.pilot.api.availability
import dev.omni.pilot.api.book
import dev.omni.pilot.api.member
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.AppointmentType
import dev.omni.pilot.api.model.AppointmentTypeKind
import dev.omni.pilot.api.model.AvailabilityEligibility
import dev.omni.pilot.api.model.BookBody
import dev.omni.pilot.api.model.OfferedStart
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.providers
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.appointments.TypeOption
import dev.omni.pilot.appointments.memberTypeOptions
import dev.omni.pilot.appointments.preselectedType
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.MemberCredit
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.calendar.startsByDay
import dev.omni.pilot.onboarding.errorRef
import java.time.LocalDate
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext

/** Today and the 13 days after it: the 14 local days a member can book into. */
const val SELF_BOOKING_DAYS = 14

/** The time was taken, or is no longer offered: the choice goes, the times are read again (Review Focus 2). */
private val TIME_GONE = setOf("SLOT_UNAVAILABLE", "OUTSIDE_AVAILABILITY", "PROVIDER_UNAVAILABLE")

/**
 * [types] are the session types this member may book (trainer sessions, and couples sessions for a linked member); more
 * than one means the member picks first. [couplesLeft] is shown only for a linked member.
 * [error] is an errorRef. [shown] is any day of the week on show in the strip; [jumped] says the first week with a
 * time is shown instead of the current one. [noTrainer] is a loaded answer with no provider (or booking type) to book.
 */
data class SelfBookingState(
    val days: List<LocalDate> = emptyList(),
    val selectedDay: LocalDate? = null,
    val shown: LocalDate? = null,
    val jumped: Boolean = false,
    val starts: Map<LocalDate, List<OfferedStart>> = emptyMap(),
    val chosen: OfferedStart? = null,
    val eligibility: AvailabilityEligibility? = null,
    val provider: Provider? = null,
    val type: AppointmentType? = null,
    val types: List<AppointmentType> = emptyList(),
    /** [types] with the reason each cannot be booked (D472); a blocked one is shown disabled. */
    val typeOptions: List<TypeOption> = emptyList(),
    val workoutsLeft: Int? = null,
    /** The member's own personal credit, to tell expired packages from no workouts when every option is blocked. */
    val credit: MemberCredit? = null,
    val couplesLeft: Int? = null,
    val loaded: Boolean = false,
    val noTrainer: Boolean = false,
    val confirmOpen: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val done: Appointment? = null,
) {
    private fun weekAround(d: LocalDate?) = d?.let { JerusalemTime.weekOf(it) }.orEmpty()

    /** The strip pages back only while its week still holds a day from today on. */
    val canPrev: Boolean get() = shown != null && days.isNotEmpty() && weekAround(shown.minusDays(7)).lastOrNull()?.let { it >= days.first() } == true

    /** The strip pages forward only while the next week still holds one of the 14 days. */
    val canNext: Boolean get() = shown != null && days.isNotEmpty() && weekAround(shown.plusDays(7)).firstOrNull()?.let { it <= days.last() } == true
}

/** A member books one session with their trainer: a day, a time, a confirmation. */
class SelfBookingViewModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val newKey: () -> String = ::newIdempotencyKey,
    private val today: () -> LocalDate = { JerusalemTime.today() },
) {
    private val _state = MutableStateFlow(SelfBookingState())
    val state: StateFlow<SelfBookingState> = _state.asStateFlow()

    private val mutex = Mutex()

    /** Counts type picks: a read that finds the count moved on belongs to a pick that was replaced and drops its answer. */
    private val pickGen = AtomicInteger()

    /** The key of the booking the open confirm window stands for; kept for every retry of it. */
    private var key: String? = null

    /** True once a load has succeeded: a second call (the screen is set again after a rotation) must not wipe the choices. */
    private var loadedOnce = false

    private var allTypes: List<AppointmentType> = emptyList()

    /** True once the member's own record has been read; [linked] is then whether it belongs to a couple. */
    private var ownRead = false
    private var linked = false
    private var own: Member? = null

    /** The offered types with their blocks: only a linked member with a readable record is judged (an unlinked one is unchanged). */
    private fun options(): List<TypeOption> {
        val m = own
        val types = offered()
        return if (linked && m != null) memberTypeOptions(types, m) else types.map { TypeOption(it, null) }
    }

    /** Trainer sessions, and couples sessions for a linked member (an unreadable record counts as unlinked). */
    private fun offered(): List<AppointmentType> =
        allTypes.filter { it.enabled && (it.kind == AppointmentTypeKind.TRAINER_SESSION || (linked && it.kind == AppointmentTypeKind.COUPLES_SESSION)) }

    /**
     * Reads the trainer, the booking type and the next 14 days of times. Runs to the end once: a call that is cancelled
     * (the screen left while it was out) or fails runs again next time, one after a success does nothing.
     */
    suspend fun load() {
        if (loadedOnce) {
            // Keeps the choices; only an own-member read that was cut off or failed is made again.
            if (!ownRead) {
                readOwn()
                _state.update { it.copy(types = offered(), typeOptions = options()) }
            }
            return
        }
        val first = today()
        val days = List(SELF_BOOKING_DAYS) { first.plusDays(it.toLong()) }
        _state.value = SelfBookingState(days = days, shown = first)
        key = null
        try {
            allTypes = api.appointmentTypes(acting.branchId, acting.role)
            // A couples type is only offered to a linked member, so their own record is read first when one exists.
            val readFirst = allTypes.any { it.enabled && it.kind == AppointmentTypeKind.COUPLES_SESSION }
            if (readFirst) readOwn()
            val types = offered()
            val options = options()
            _state.update { it.copy(types = types, typeOptions = options) }
            if (linked && readFirst) {
                // A linked member is judged by their own counts (D472): a lone usable type opens, otherwise they choose or none is usable.
                val pre = preselectedType(options)
                if (pre == null) {
                    _state.update { it.copy(loaded = true) }
                    loadedOnce = true
                    return
                }
                if (!openType(pre)) return
                loadedOnce = readTimes(jump = true)
                return
            }
            if (types.size > 1) {
                // The member picks a type first; nothing else is read until then.
                _state.update { it.copy(loaded = true) }
                loadedOnce = true
                if (!readFirst) readOwn()
                return
            }
            if (!openType(types.firstOrNull())) return
            // The times are on show (and can be chosen) from here, so the latch closes before the workouts are read.
            loadedOnce = readTimes(jump = true)
            if (!readFirst) readOwn()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(loaded = true, error = errorRef(e)) }
        }
    }

    /**
     * The member picks among several types: the trainer for that type and its times are read. A second pick starts over
     * (the strip, the chosen time and the booking key are the new type's).
     */
    suspend fun pickType(id: String) {
        val s = _state.value
        val type = s.types.firstOrNull { it.id == id } ?: return
        if (s.typeOptions.firstOrNull { it.type.id == id }?.block != null) return
        // The same chip again is a no-op while its times are on show; after a failed times read (no eligibility yet) or with no
        // trainer it reads again.
        if (type.id == s.type?.id && !s.noTrainer && s.eligibility != null) return
        key = null
        val mine = pickGen.incrementAndGet()
        _state.update {
            it.copy(
                provider = null, type = null, starts = emptyMap(), eligibility = null, chosen = null, selectedDay = null,
                shown = it.days.firstOrNull(), jumped = false, noTrainer = false, confirmOpen = false, error = null,
            )
        }
        try {
            if (openType(type)) loadedOnce = readTimes(jump = true)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (mine == pickGen.get()) _state.update { it.copy(loaded = true, error = errorRef(e)) }
        }
    }

    /**
     * Reads the trainer for [type]; false (and the no-trainer answer) when there is no type or no trainer, or when a newer
     * pick took over while the trainer was read (then nothing is written).
     */
    private suspend fun openType(type: AppointmentType?): Boolean {
        val mine = pickGen.get()
        val provider = type?.let { api.providers(acting.branchId, acting.role, kind = "trainer", typeId = it.id).firstOrNull() }
        if (mine != pickGen.get()) return false
        if (type == null || provider == null) {
            _state.update { it.copy(loaded = true, noTrainer = true) }
            loadedOnce = true
            return false
        }
        _state.update { it.copy(provider = provider, type = type) }
        return true
    }

    fun selectDay(day: LocalDate) {
        _state.update { it.copy(selectedDay = day, shown = day, jumped = false, chosen = null) }
    }

    /** Pages the strip to the week before or after the one on show. */
    fun prevWeek() = page(-7)

    fun nextWeek() = page(7)

    /**
     * The new week opens on its first day with a time, or on no day; a time chosen in the other week is let go. (Expo keeps
     * the old day selected, `SelfBooking.tsx:178-193`, which leaves the day's times under another week.)
     */
    private fun page(delta: Long) {
        _state.update { s ->
            val shown = s.shown ?: return@update s
            val moved = shown.plusDays(delta)
            s.copy(shown = moved, selectedDay = JerusalemTime.weekOf(moved).firstOrNull { it in s.starts }, chosen = null, jumped = false)
        }
    }

    fun choose(s: OfferedStart) {
        key = null // a kept key belongs to the body it first went with
        _state.update { it.copy(chosen = s) }
    }

    /** Opens the confirm window; this booking now has its own key. */
    fun openConfirm() {
        if (_state.value.chosen == null) return
        key = newKey()
        _state.update { it.copy(confirmOpen = true, error = null) }
    }

    fun dismissConfirm() {
        _state.update { it.copy(confirmOpen = false, error = null) }
    }

    /**
     * Books the chosen time. A second press while the first is out does nothing. When the answer may have been lost
     * ([answerMayBeLost]: a dropped connection, a 5xx or OPERATION_IN_PROGRESS) the same key goes again, the window stays open
     * and the server answers once; after any other answer a new key does.
     */
    suspend fun confirm() {
        if (!mutex.tryLock()) return
        var reload = false
        try {
            val s = _state.value
            val provider = s.provider ?: return
            val type = s.type ?: return
            val chosen = s.chosen ?: return
            val intent = key ?: newKey().also { key = it }
            _state.update { it.copy(busy = true, error = null) }
            // The request is out: it runs to its answer even if the screen (and the scope it was launched from) is gone, so the
            // booking is announced either way.
            withContext(NonCancellable) {
                try {
                    val booked = api.book(
                        acting.branchId, acting.role,
                        BookBody(provider_staff_id = provider.id, appointment_type_id = type.id, starts_at = chosen.starts_at),
                        Mutation(intent),
                    )
                    key = null
                    _state.update { it.copy(done = booked, confirmOpen = false) }
                    AppointmentChanges.changed(booked.id)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    if (answerMayBeLost(e)) {
                        _state.update { it.copy(error = errorRef(e)) }
                        return@withContext
                    }
                    key = newKey()
                    val code = (e as? ApiProblem)?.code
                    reload = code in TIME_GONE
                    // Only a time that is gone closes the window; every other refusal (the member's own overlap, a partner's overlap or
                    // missing couples workout) shows inside it, as Expo does (`SelfBooking.tsx:121-125`).
                    _state.update { if (reload) it.copy(chosen = null, confirmOpen = false, error = errorRef(e)) else it.copy(error = errorRef(e)) }
                }
            }
        } finally {
            _state.update { it.copy(busy = false) }
            mutex.unlock()
        }
        if (reload) readTimes(jump = false)
    }

    /** True when the times were read. */
    private suspend fun readTimes(jump: Boolean): Boolean {
        val s = _state.value
        val provider = s.provider ?: return true
        val type = s.type ?: return true
        val mine = pickGen.get()
        val range = JerusalemTime.rangeOf(s.days.first(), s.days.last())
        try {
            val answer = api.availability(
                acting.branchId, acting.role,
                AvailabilityQuery(providerStaffId = provider.id, appointmentTypeId = type.id, from = range.from, to = range.to),
            )
            // Another type was picked while this was out: its times are not this type's.
            if (mine != pickGen.get()) return true
            val byDay = if (answer.eligibility.bookable) startsByDay(answer.offered_starts.orEmpty()) else emptyMap()
            _state.update { cur ->
                val selected = cur.selectedDay?.takeIf { it in byDay } ?: byDay.keys.minOrNull()
                cur.copy(
                    starts = byDay,
                    eligibility = answer.eligibility,
                    selectedDay = selected,
                    shown = if (selected != null && selected != cur.selectedDay) selected else cur.shown,
                    jumped = jump && selected != null && selected !in JerusalemTime.weekOf(cur.days.first()),
                    loaded = true,
                )
            }
            return true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (mine != pickGen.get()) return true
            _state.update { it.copy(loaded = true, error = it.error ?: errorRef(e)) }
            return false
        }
    }

    /**
     * The member's own record, the only member read a member makes: the workouts lines and whether a couples type is
     * offered. Best effort: a failure counts as unlinked, never a reason to fail the screen.
     */
    private suspend fun readOwn() {
        val id = acting.memberId ?: return
        try {
            val m = api.member(acting.branchId, acting.role, id)
            linked = m.couple_id != null
            own = m
            ownRead = true
            _state.update { it.copy(workoutsLeft = m.credit?.available, credit = m.credit, couplesLeft = if (linked) m.couples_credit?.available else null) }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
        }
    }
}
