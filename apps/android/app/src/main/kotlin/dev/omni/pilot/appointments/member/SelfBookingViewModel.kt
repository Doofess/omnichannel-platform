package dev.omni.pilot.appointments.member

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiNetworkError
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.AvailabilityQuery
import dev.omni.pilot.api.Mutation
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
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.calendar.startsByDay
import dev.omni.pilot.onboarding.errorRef
import java.time.LocalDate
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex

/** Today and the 13 days after it: the 14 local days a member can book into. */
const val SELF_BOOKING_DAYS = 14

/** The time was taken, or is no longer offered: the choice goes, the times are read again (Review Focus 2). */
private val TIME_GONE = setOf("SLOT_UNAVAILABLE", "OUTSIDE_AVAILABILITY", "PROVIDER_UNAVAILABLE")

/** The member already has an appointment then: they must pick another time, so nothing is offered again. */
private const val OVERLAP = "MEMBER_SELF_BOOKING_OVERLAP"

/**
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
    val workoutsLeft: Int? = null,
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

    /** The key of the booking the open confirm window stands for; kept for every retry of it. */
    private var key: String? = null

    /** True once a load has succeeded: a second call (the screen is set again after a rotation) must not wipe the choices. */
    private var loadedOnce = false

    /**
     * Reads the trainer, the booking type and the next 14 days of times. Runs to the end once: a call that is cancelled
     * (the screen left while it was out) or fails runs again next time, one after a success does nothing.
     */
    suspend fun load() {
        if (loadedOnce) {
            // Keeps the choices; only a workouts read that was cut off is made again.
            if (_state.value.workoutsLeft == null) readWorkouts()
            return
        }
        val first = today()
        val days = List(SELF_BOOKING_DAYS) { first.plusDays(it.toLong()) }
        _state.value = SelfBookingState(days = days, shown = first)
        key = null
        try {
            val type = api.appointmentTypes(acting.branchId, acting.role)
                .firstOrNull { it.enabled && it.kind == AppointmentTypeKind.TRAINER_SESSION }
            val provider = type?.let { api.providers(acting.branchId, acting.role, kind = "trainer", typeId = it.id).firstOrNull() }
            if (type == null || provider == null) {
                _state.update { it.copy(loaded = true, noTrainer = true) }
                loadedOnce = true
                return
            }
            _state.update { it.copy(provider = provider, type = type) }
            // The times are on show (and can be chosen) from here, so the latch closes before the workouts are read.
            loadedOnce = readTimes(jump = true)
            readWorkouts()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(loaded = true, error = errorRef(e)) }
        }
    }

    fun selectDay(day: LocalDate) {
        _state.update { it.copy(selectedDay = day, shown = day, jumped = false, chosen = null) }
    }

    /** Pages the strip to the week before or after the one on show. */
    fun prevWeek() = page(-7)

    fun nextWeek() = page(7)

    private fun page(delta: Long) {
        _state.update { s ->
            val shown = s.shown ?: return@update s
            s.copy(shown = shown.plusDays(delta), jumped = false)
        }
    }

    fun choose(s: OfferedStart) {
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
     * Books the chosen time. A second press while the first is out does nothing. After a dropped connection the same key
     * goes again (the server answers once); after any answer from the server a new one does.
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
            } catch (e: ApiNetworkError) {
                _state.update { it.copy(error = errorRef(e)) }
            } catch (e: Exception) {
                key = newKey()
                val code = (e as? ApiProblem)?.code
                reload = code in TIME_GONE
                val clears = reload || code == OVERLAP
                _state.update { if (clears) it.copy(chosen = null, confirmOpen = false, error = errorRef(e)) else it.copy(error = errorRef(e)) }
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
        val range = JerusalemTime.rangeOf(s.days.first(), s.days.last())
        try {
            val answer = api.availability(
                acting.branchId, acting.role,
                AvailabilityQuery(providerStaffId = provider.id, appointmentTypeId = type.id, from = range.from, to = range.to),
            )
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
            _state.update { it.copy(loaded = true, error = it.error ?: errorRef(e)) }
            return false
        }
    }

    /** Best effort: the workouts line is a courtesy, never a reason to fail the screen. */
    private suspend fun readWorkouts() {
        val id = acting.memberId ?: return
        try {
            val m = api.member(acting.branchId, acting.role, id)
            _state.update { it.copy(workoutsLeft = m.credit?.available) }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
        }
    }
}
