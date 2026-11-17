package dev.omni.pilot.tours

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.answerMayBeLost
import dev.omni.pilot.api.appointmentTypes
import dev.omni.pilot.api.bookTour
import dev.omni.pilot.api.model.AppointmentType
import dev.omni.pilot.api.model.CreateTourBody
import dev.omni.pilot.api.model.Tour
import dev.omni.pilot.api.model.TourGiver
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.tourGivers
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.appointments.staff.bookableTypes
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.onboarding.normalizePhone
import dev.omni.pilot.strings.K
import java.time.Instant
import java.time.LocalDate
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex

/** The longest guest name the server takes. */
const val TOUR_NAME_MAX = 80

/** Where New tour opens: the [day] to book on (today when null) and the [giver] a manager came from (null for My tours). */
data class TourBookArgs(val day: LocalDate? = null, val giver: String? = null)

/**
 * The New tour form. [phone] is what was typed (kept beside an error); [phoneError] and [error] are catalog keys or
 * error codes. [nextFree] is the giver's first free start after a taken slot (SLOT_UNAVAILABLE), [created] the booked tour.
 */
data class TourBookState(
    val slot: TourSlot,
    val giverId: String? = null,
    val givers: List<TourGiver> = emptyList(),
    /** The appointment types this role may book, for the type dropdown beside Tour; empty when they could not be read. */
    val types: List<AppointmentType> = emptyList(),
    val name: String = "",
    val phone: String = "",
    val nameMissing: Boolean = false,
    val phoneError: String? = null,
    val busy: Boolean = false,
    val error: String? = null,
    val nextFree: String? = null,
    val created: Tour? = null,
)

/** One write intent: its key is reused after an answer that may have been lost, and renewed when the body changes. */
internal class WriteIntent(private val newKey: () -> String) {
    private var key: String? = null
    private var body: Any? = null

    fun keyFor(next: Any): String {
        if (key == null || body != next) key = newKey()
        body = next
        return key!!
    }

    /** The server answered for good (or with an error that is not a lost answer): the next try is a new intent. */
    fun settle() {
        key = null
        body = null
    }
}

/**
 * Books a receptionist tour (D382, D396-D404). The start is a Jerusalem day and a five-minute mark; Now reads the clock at
 * the press, so a walk-in at 10:07 is booked 10:05-10:15. A receptionist books for themselves and never names a giver; a role
 * that books any tour picks one from the receptionists, with the busy ones marked for the chosen start.
 */
class TourBookViewModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val args: TourBookArgs,
    private val scope: CoroutineScope,
    private val clock: () -> Instant = Instant::now,
    newKey: () -> String = ::newIdempotencyKey,
) {
    private val intent = WriteIntent(newKey)
    private val sending = Mutex()

    /** Whether the form offers the giver picker (a role that books any tour). */
    val offersGiverPicker: Boolean get() = acting.staff.booksAnyTour

    /** True while the start came from the clock (opened on today, or Now): Book then reads the clock again. */
    private var followNow = false

    private val _state = MutableStateFlow(TourBookState(slot = initialSlot()))
    val state: StateFlow<TourBookState> = _state.asStateFlow()

    private fun initialSlot(): TourSlot {
        val today = JerusalemTime.today(clock())
        val day = args.day ?: today
        // Today opens on the current mark; another day on 09:00.
        followNow = day == today
        return if (day == today) TourSlot.ofMark(clock()).copy(day = day) else TourSlot(day, 9 * 60)
    }

    /** Reads the givers for the chosen start (a role that picks one) and preselects the one named on the way in. */
    suspend fun start() = coroutineScope {
        // Beside the givers, never before them: Book waits for a giver, not for the other types.
        launch { loadTypes() }
        if (offersGiverPicker) {
            _state.update { it.copy(giverId = it.giverId ?: args.giver) }
            loadGivers()
        }
    }

    /** The other types the type dropdown offers; a read that fails leaves Tour alone, with no error (the form works offline of it). */
    private suspend fun loadTypes() {
        try {
            val types = bookableTypes(api.appointmentTypes(acting.branchId, acting.role), acting.role, acting.staff)
            _state.update { it.copy(types = types) }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
        }
    }

    private suspend fun loadGivers() {
        try {
            val givers = api.tourGivers(acting.branchId, acting.role, _state.value.slot.startsAt().toString())
            // A list of one is the choice: the giver field shows it as chosen and fixed.
            _state.update { it.copy(givers = givers, giverId = it.giverId ?: givers.singleOrNull()?.staff_id) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = errorRef(e)) }
        }
    }

    private fun changed(change: (TourBookState) -> TourBookState) {
        _state.update { change(it).copy(nextFree = null, error = null) }
    }

    private fun slotChanged(next: TourSlot) {
        changed { it.copy(slot = next) }
        if (offersGiverPicker) scope.launch { loadGivers() }
    }

    fun setName(text: String) = changed { it.copy(name = text.take(TOUR_NAME_MAX), nameMissing = false) }

    fun setPhone(text: String) = changed { it.copy(phone = text, phoneError = null) }

    fun setDay(day: LocalDate) {
        followNow = false
        slotChanged(_state.value.slot.onDay(day))
    }

    fun step(marks: Int) {
        followNow = false
        slotChanged(_state.value.slot.step(marks))
    }

    /** The current five-minute mark, read now (never an earlier one: the server refuses a start in the past). */
    fun now() {
        followNow = true
        slotChanged(TourSlot.ofMark(clock()))
    }

    suspend fun pickGiver(id: String) {
        _state.update { it.copy(giverId = id, error = null) }
    }

    /** Books the tour at the free start the server named; one press. */
    suspend fun bookAtNextFree() {
        val next = _state.value.nextFree ?: return
        followNow = false
        _state.update { it.copy(slot = TourSlot.of(next), nextFree = null, error = null) }
        submit()
    }

    /** Checks the form (a blank name and a phone that is no number send nothing) and books. A second press while one is out does nothing. */
    suspend fun submit() {
        if (!sending.tryLock()) return
        try {
            // Following the clock: the start is the mark now, so a form left open never sends a start the server calls past.
            if (followNow) _state.update { it.copy(slot = TourSlot.ofMark(clock())) }
            val s = _state.value
            val name = s.name.trim()
            val phone = normalizePhone(s.phone)
            if (name.isEmpty() || phone == null) {
                _state.update { it.copy(nameMissing = name.isEmpty(), phoneError = if (phone == null) K.TOURS_PHONE_INVALID else null) }
                return
            }
            val body = CreateTourBody(
                giver_staff_id = if (offersGiverPicker) s.giverId else null,
                starts_at = s.slot.startsAt().toString(),
                guest_name = name,
                guest_phone_e164 = phone,
            )
            _state.update { it.copy(busy = true, error = null, nextFree = null) }
            try {
                val tour = api.bookTour(acting.branchId, acting.role, body, Mutation(intent.keyFor(body)))
                intent.settle()
                _state.update { it.copy(created = tour) }
                AppointmentChanges.changed(tour.id)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // A lost answer keeps the key: the same press again is answered once by the server. It also stops
                // following the clock, so a retry after the next 5-minute mark sends the same start, not a second tour.
                if (answerMayBeLost(e)) followNow = false else intent.settle()
                val free = (e as? ApiProblem)?.takeIf { it.code == "SLOT_UNAVAILABLE" }
                _state.update { it.copy(error = errorRef(e), nextFree = free?.nextFreeStartsAt) }
            }
        } finally {
            _state.update { it.copy(busy = false) }
            sending.unlock()
        }
    }
}
