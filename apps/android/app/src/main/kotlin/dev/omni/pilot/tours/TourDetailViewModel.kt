package dev.omni.pilot.tours

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.TourMark
import dev.omni.pilot.api.answerMayBeLost
import dev.omni.pilot.api.cancelTour
import dev.omni.pilot.api.editTourGuest
import dev.omni.pilot.api.markTour
import dev.omni.pilot.api.model.CancelTourBody
import dev.omni.pilot.api.model.EditTourGuestBody
import dev.omni.pilot.api.model.MoveTourBody
import dev.omni.pilot.api.model.Reason
import dev.omni.pilot.api.model.Tour
import dev.omni.pilot.api.model.TourAllowedAction
import dev.omni.pilot.api.model.TourGiver
import dev.omni.pilot.api.moveTour
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.preparedTourWhatsapp
import dev.omni.pilot.api.tour
import dev.omni.pilot.api.tourGivers
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.onboarding.normalizePhone
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.Feedback
import java.time.LocalDate
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex

/** The longest note the server takes with the reason Other. */
const val TOUR_NOTE_MAX = 500

sealed interface TourDetailState {
    data object Loading : TourDetailState

    data class Loaded(val tour: Tour) : TourDetailState

    /** The tour does not exist or is not this role to read (the same answer for both). */
    data object Gone : TourDetailState

    /** [error] is an errorRef. */
    data class Failed(val error: String) : TourDetailState
}

/** The cancel window: one of the three reasons (null until chosen), a note only with Other. [error] is an errorRef. */
data class TourCancelForm(
    val reason: Reason? = null,
    val note: String = "",
    val reasonMissing: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
)

/** The move window: a new start, and for a role that books any tour the giver (the tour own giver first). */
data class TourMoveForm(
    val slot: TourSlot,
    val giverId: String? = null,
    val givers: List<TourGiver> = emptyList(),
    val busy: Boolean = false,
    val error: String? = null,
)

/** The correct-details window, filled with what the tour holds. */
data class TourCorrectForm(
    val name: String,
    val phone: String,
    val nameMissing: Boolean = false,
    val phoneError: String? = null,
    val busy: Boolean = false,
    val error: String? = null,
)

/** What surrounds the tour: the last error, the WhatsApp notes, the three windows (non-null while open). */
data class TourExtras(
    val error: String? = null,
    /** WhatsApp was opened with the prepared text. Opening is not delivery. */
    val whatsappOpened: Boolean = false,
    val whatsappMissing: Boolean = false,
    val cancel: TourCancelForm? = null,
    val move: TourMoveForm? = null,
    val correct: TourCorrectForm? = null,
)

private const val VERSION_CONFLICT = "VERSION_CONFLICT"

/**
 * One tour with the actions the server lists for this viewer (`allowed_actions`; the app derives nothing from role names).
 * WhatsApp opens a prepared message in the chosen language: only an https link is handed on, nothing is sent from here
 * and there is no call button (D403). Each write has its own key, reused after an answer that may have been lost and
 * renewed when its body changes; a VERSION_CONFLICT reads the tour again and keeps the window.
 */
class TourDetailViewModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val id: String,
    private val external: ExternalLinks,
    /** Outlives the screen: the givers read for a move runs here. */
    val scope: CoroutineScope,
    newKey: () -> String = ::newIdempotencyKey,
) {
    private val branchId get() = acting.branchId
    private val role get() = acting.role

    private val _state = MutableStateFlow<TourDetailState>(TourDetailState.Loading)
    val state: StateFlow<TourDetailState> = _state.asStateFlow()

    private val _extras = MutableStateFlow(TourExtras())
    val extras: StateFlow<TourExtras> = _extras.asStateFlow()

    private val cancelIntent = WriteIntent(newKey)
    private val moveIntent = WriteIntent(newKey)
    private val correctIntent = WriteIntent(newKey)
    private val markIntent = WriteIntent(newKey)
    private val sending = Mutex()

    /** Whether the move window may change the giver (a role that books any tour). */
    val mayChangeGiver: Boolean get() = acting.staff.booksAnyTour

    private fun current(): Tour? = (_state.value as? TourDetailState.Loaded)?.tour

    /** Reads the tour. A failed read can be tried again by calling this again. */
    suspend fun load() {
        read()
    }

    /** Reads the tour again whenever another screen changes it. Runs until cancelled. */
    suspend fun watch() {
        AppointmentChanges.events.collect { changed -> if (changed == id || changed == AppointmentChanges.ALL) read() }
    }

    private suspend fun read(): Boolean {
        try {
            _state.value = TourDetailState.Loaded(api.tour(branchId, role, id))
            return true
        } catch (e: CancellationException) {
            throw e
        } catch (e: ApiProblem) {
            if (e.code == "NOT_FOUND") {
                _state.value = TourDetailState.Gone
                _extras.update { it.copy(cancel = null, move = null, correct = null) }
            } else if (_state.value !is TourDetailState.Loaded) {
                _state.value = TourDetailState.Failed(errorRef(e))
            }
        } catch (e: Exception) {
            if (_state.value !is TourDetailState.Loaded) _state.value = TourDetailState.Failed(errorRef(e))
        }
        return false
    }

    private fun applied(done: Tour) {
        _state.value = TourDetailState.Loaded(done)
        AppointmentChanges.changed(id)
    }

    // ---- WhatsApp

    /** Asks for the prepared message in [language] (`he` or `en`) and opens the link. Opening is not delivery. */
    suspend fun whatsapp(language: String) {
        _extras.update { it.copy(error = null, whatsappMissing = false, whatsappOpened = false) }
        try {
            val prepared = api.preparedTourWhatsapp(branchId, role, id, language)
            if (!prepared.whatsapp_url.startsWith("https://")) {
                _extras.update { it.copy(error = K.COMMON_UNEXPECTED_ERROR) }
            } else if (external.open(prepared.whatsapp_url)) {
                _extras.update { it.copy(whatsappOpened = true) }
            } else {
                _extras.update { it.copy(whatsappMissing = true) }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _extras.update { it.copy(error = errorRef(e)) }
        }
    }

    fun dismissNotes() = _extras.update { it.copy(whatsappMissing = false, error = null, whatsappOpened = false) }

    // ---- cancel

    fun openCancel() = _extras.update { it.copy(cancel = TourCancelForm(), error = null) }

    fun closeCancel() = _extras.update { it.copy(cancel = null) }

    /** Picks the reason by its wire name; a note typed for Other is dropped when another reason is chosen. */
    fun setCancelReason(wire: String) {
        val reason = Reason.entries.firstOrNull { it.name == wire } ?: return
        _extras.update { e ->
            e.cancel?.let { f -> e.copy(cancel = f.copy(reason = reason, reasonMissing = false, note = if (reason == Reason.other) f.note else "")) } ?: e
        }
    }

    fun setCancelNote(text: String) {
        _extras.update { e -> e.cancel?.let { f -> if (f.reason == Reason.other) e.copy(cancel = f.copy(note = text.take(TOUR_NOTE_MAX))) else e } ?: e }
    }

    /** Cancels with what the window holds; no reason sends nothing. A second press while one is out does nothing. */
    suspend fun confirmCancel() {
        val form = _extras.value.cancel ?: return
        val reason = form.reason
        if (reason == null) {
            _extras.update { e -> e.cancel?.let { e.copy(cancel = it.copy(reasonMissing = true)) } ?: e }
            return
        }
        val tour = current() ?: return
        val note = form.note.trim().takeIf { reason == Reason.other && it.isNotEmpty() }
        val body = CancelTourBody(expected_version = tour.version, reason = reason, note = note)
        write(
            intent = cancelIntent, body = body,
            busy = { b -> _extras.update { e -> e.cancel?.let { e.copy(cancel = it.copy(busy = b)) } ?: e } },
            fail = { ref -> _extras.update { e -> e.cancel?.let { e.copy(cancel = it.copy(error = ref)) } ?: e } },
            call = { key -> api.cancelTour(branchId, role, id, body, Mutation(key)) },
        ) {
            _extras.update { it.copy(cancel = null) }
            Feedback.show(K.FEEDBACK_CANCELLED)
        }
    }

    // ---- move

    /** Opens the move window on the tour start; a role that changes the giver also reads the receptionists. */
    suspend fun openMove() {
        val tour = current() ?: return
        _extras.update { it.copy(move = TourMoveForm(slot = TourSlot.of(tour.starts_at), giverId = tour.giver_staff_id), error = null) }
        if (mayChangeGiver) loadMoveGivers()
    }

    private suspend fun loadMoveGivers() {
        val form = _extras.value.move ?: return
        try {
            val givers = api.tourGivers(branchId, role, form.slot.startsAt().toString(), current()?.id)
            _extras.update { e -> e.move?.let { e.copy(move = it.copy(givers = givers)) } ?: e }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _extras.update { x -> x.move?.let { x.copy(move = it.copy(error = errorRef(e))) } ?: x }
        }
    }

    fun closeMove() = _extras.update { it.copy(move = null) }

    private fun moveSlot(change: (TourSlot) -> TourSlot) {
        _extras.update { e -> e.move?.let { e.copy(move = it.copy(slot = change(it.slot), error = null)) } ?: e }
        if (mayChangeGiver) scope.launch { loadMoveGivers() }
    }

    fun moveStep(marks: Int) = moveSlot { it.step(marks) }

    fun moveDay(day: LocalDate) = moveSlot { it.onDay(day) }

    /** The current five-minute mark (the server refuses an earlier start). */
    fun moveNow(clock: () -> java.time.Instant = java.time.Instant::now) = moveSlot { TourSlot.ofMark(clock()) }

    fun moveGiver(giverId: String) = _extras.update { e -> e.move?.let { e.copy(move = it.copy(giverId = giverId, error = null)) } ?: e }

    suspend fun confirmMove() {
        val form = _extras.value.move ?: return
        val tour = current() ?: return
        val giver = form.giverId?.takeIf { mayChangeGiver && it != tour.giver_staff_id }
        val body = MoveTourBody(starts_at = form.slot.startsAt().toString(), giver_staff_id = giver, expected_version = tour.version)
        write(
            intent = moveIntent, body = body,
            busy = { b -> _extras.update { e -> e.move?.let { e.copy(move = it.copy(busy = b)) } ?: e } },
            fail = { ref -> _extras.update { e -> e.move?.let { e.copy(move = it.copy(error = ref)) } ?: e } },
            call = { key -> api.moveTour(branchId, role, id, body, Mutation(key)) },
        ) {
            _extras.update { it.copy(move = null) }
            Feedback.show(K.FEEDBACK_MOVED)
        }
    }

    // ---- correct the guest

    fun openCorrect() {
        val guest = current()?.guest ?: return
        _extras.update { it.copy(correct = TourCorrectForm(name = guest.name, phone = guest.phone_e164), error = null) }
    }

    fun closeCorrect() = _extras.update { it.copy(correct = null) }

    fun setCorrectName(text: String) =
        _extras.update { e -> e.correct?.let { e.copy(correct = it.copy(name = text.take(TOUR_NAME_MAX), nameMissing = false)) } ?: e }

    fun setCorrectPhone(text: String) =
        _extras.update { e -> e.correct?.let { e.copy(correct = it.copy(phone = text, phoneError = null)) } ?: e }

    /** A blank name and a phone that is no number send nothing and keep what was typed. */
    suspend fun confirmCorrect() {
        val form = _extras.value.correct ?: return
        val tour = current() ?: return
        val name = form.name.trim()
        val phone = normalizePhone(form.phone)
        if (name.isEmpty() || phone == null) {
            _extras.update { e -> e.correct?.let { e.copy(correct = it.copy(nameMissing = name.isEmpty(), phoneError = if (phone == null) K.TOURS_PHONE_INVALID else null)) } ?: e }
            return
        }
        val body = EditTourGuestBody(guest_name = name, guest_phone_e164 = phone, expected_version = tour.version)
        write(
            intent = correctIntent, body = body,
            busy = { b -> _extras.update { e -> e.correct?.let { e.copy(correct = it.copy(busy = b)) } ?: e } },
            fail = { ref -> _extras.update { e -> e.correct?.let { e.copy(correct = it.copy(error = ref)) } ?: e } },
            call = { key -> api.editTourGuest(branchId, role, id, body, Mutation(key)) },
        ) {
            _extras.update { it.copy(correct = null) }
            Feedback.show(K.FEEDBACK_SAVED)
        }
    }

    // ---- marks

    /** Marks the guest came (true), did not come (false) or clears the mark (null). A no-show is not a cancellation (D401). */
    suspend fun setAttended(value: Boolean?) = mark(TourMark(setAttended = true, attended = value))

    suspend fun setJoined(value: Boolean) = mark(TourMark(joined = value))

    private suspend fun mark(mark: TourMark) {
        val tour = current() ?: return
        write(
            intent = markIntent, body = tour.version to mark,
            busy = {}, fail = { ref -> _extras.update { it.copy(error = ref) } },
            call = { key -> api.markTour(branchId, role, id, tour.version, mark, Mutation(key)) },
        ) {}
    }

    // ---- the shared write

    private suspend fun write(
        intent: WriteIntent,
        body: Any,
        busy: (Boolean) -> Unit,
        fail: (String) -> Unit,
        call: suspend (key: String) -> Tour,
        done: () -> Unit,
    ) {
        if (!sending.tryLock()) return
        try {
            busy(true)
            _extras.update { it.copy(error = null) }
            try {
                val tour = call(intent.keyFor(body))
                intent.settle()
                applied(tour)
                done()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // A lost answer keeps the key: the same press again is answered once by the server.
                if (!answerMayBeLost(e)) intent.settle()
                fail(errorRef(e))
                if ((e as? ApiProblem)?.code == VERSION_CONFLICT || (e as? ApiProblem)?.code == "NOT_FOUND") read()
            }
        } finally {
            busy(false)
            sending.unlock()
        }
    }

    /** The buttons the page shows, from `allowed_actions` only. */
    fun offers(action: TourAllowedAction): Boolean = current()?.allowed_actions?.contains(action) == true
}
