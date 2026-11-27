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
import dev.omni.pilot.onboarding.readPhoneField
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.phoneForEditing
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

/**
 * The edit window, filled with what the tour holds: the guest's name and phone ([guest], only with `edit_guest` and a guest
 * who is not erased) and the start with, for a role that books any tour, the giver ([moves], only with `move`). [timeSaved]
 * is set when the move was saved and the guest request then failed: the window stays, and the next Save sends only the guest.
 */
data class TourEditForm(
    val moves: Boolean,
    val guest: Boolean,
    val slot: TourSlot,
    val giverId: String? = null,
    val givers: List<TourGiver> = emptyList(),
    val name: String = "",
    val phone: String = "",
    val nameMissing: Boolean = false,
    val phoneError: String? = null,
    val timeSaved: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
) {
    /**
     * The form after a re-read brought [after] in place of [before]: every field the viewer has not touched (still equal to
     * [before]'s value) follows [after]; a changed one keeps its typed value. A guest erased meanwhile, or no longer
     * editable ([guestAllowed] false), closes the guest part and clears it.
     */
    fun following(before: Tour, after: Tour, guestAllowed: Boolean): TourEditForm {
        var f = this
        if (f.slot == TourSlot.of(before.starts_at)) f = f.copy(slot = TourSlot.of(after.starts_at))
        if (f.giverId == before.giver_staff_id) f = f.copy(giverId = after.giver_staff_id)
        if (!guestAllowed || after.guest == null) return f.copy(guest = false, name = "", phone = "", nameMissing = false, phoneError = null)
        if (f.guest) {
            if (f.name == before.guest?.name.orEmpty()) f = f.copy(name = after.guest.name)
            if (f.phone == before.guest?.phone_e164?.let(::phoneForEditing).orEmpty()) f = f.copy(phone = phoneForEditing(after.guest.phone_e164))
        }
        return f
    }
}

/** What surrounds the tour: the last error, the WhatsApp notes, the two windows (non-null while open). */
data class TourExtras(
    val error: String? = null,
    /** WhatsApp was opened with the prepared text. Opening is not delivery. */
    val whatsappOpened: Boolean = false,
    val whatsappMissing: Boolean = false,
    val cancel: TourCancelForm? = null,
    val edit: TourEditForm? = null,
    /** A mark request is out: the switches wait, as on Windows. */
    val marking: Boolean = false,
)

private const val VERSION_CONFLICT = "VERSION_CONFLICT"

/**
 * One tour with the actions the server lists for this viewer (`allowed_actions`; the app derives nothing from role names).
 * WhatsApp opens a prepared message in the chosen language: only an https link is handed on, nothing is sent from here
 * and there is no call button (D403). Each write has its own key, reused after an answer that may have been lost and
 * renewed when its body changes; a VERSION_CONFLICT reads the tour again and keeps the window. The edit window sends the move and the guest correction as two requests, each under its own key.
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
    private val guestIntent = WriteIntent(newKey)
    private val markIntent = WriteIntent(newKey)
    private val sending = Mutex()

    /** Whether the edit window may change the giver (a role that books any tour). */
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
                _extras.update { it.copy(cancel = null, edit = null) }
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

    // ---- edit: the time (and giver) and the guest's details in one window

    /** Whether the tour has something the viewer may edit: its time (`move`) or its guest (`edit_guest`, guest not erased). */
    private fun editableOf(tour: Tour): Pair<Boolean, Boolean> =
        tour.allowed_actions.contains(TourAllowedAction.MOVE) to (tour.allowed_actions.contains(TourAllowedAction.EDIT_GUEST) && tour.guest != null)

    /** Opens the edit window on the tour's own values; a role that changes the giver also reads the receptionists. Nothing to edit opens nothing. */
    suspend fun openEdit() {
        val tour = current() ?: return
        val (moves, guest) = editableOf(tour)
        if (!moves && !guest) return
        _extras.update {
            it.copy(
                edit = TourEditForm(
                    moves = moves, guest = guest, slot = TourSlot.of(tour.starts_at), giverId = tour.giver_staff_id,
                    name = if (guest) tour.guest?.name.orEmpty() else "", phone = if (guest) tour.guest?.phone_e164?.let(::phoneForEditing).orEmpty() else "",
                ),
                error = null,
            )
        }
        if (moves && mayChangeGiver) loadEditGivers()
    }

    private suspend fun loadEditGivers() {
        val form = _extras.value.edit ?: return
        try {
            val givers = api.tourGivers(branchId, role, form.slot.startsAt().toString(), current()?.id)
            _extras.update { e -> e.edit?.let { e.copy(edit = it.copy(givers = givers)) } ?: e }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _extras.update { x -> x.edit?.let { x.copy(edit = it.copy(error = errorRef(e))) } ?: x }
        }
    }

    fun closeEdit() = _extras.update { it.copy(edit = null) }

    private fun editSlot(change: (TourSlot) -> TourSlot) {
        _extras.update { e -> e.edit?.let { e.copy(edit = it.copy(slot = change(it.slot), error = null)) } ?: e }
        if (mayChangeGiver) scope.launch { loadEditGivers() }
    }

    fun editStep(marks: Int) = editSlot { it.step(marks) }

    fun editDay(day: LocalDate) = editSlot { it.onDay(day) }

    /** The current five-minute mark (the server refuses an earlier start). */
    fun editNow(clock: () -> java.time.Instant = java.time.Instant::now) = editSlot { TourSlot.ofMark(clock()) }

    fun editGiver(giverId: String) = _extras.update { e -> e.edit?.let { e.copy(edit = it.copy(giverId = giverId, error = null)) } ?: e }

    fun setEditName(text: String) =
        _extras.update { e -> e.edit?.let { e.copy(edit = it.copy(name = text.take(TOUR_NAME_MAX), nameMissing = false)) } ?: e }

    fun setEditPhone(text: String) =
        _extras.update { e -> e.edit?.let { e.copy(edit = it.copy(phone = text, phoneError = null)) } ?: e }

    /**
     * Saves what changed against the tour as it stands now: the move first (a changed start or giver), then the guest's
     * details with the version the move returned. A blank name or a phone that is no number sends nothing, the move
     * included. Nothing changed sends nothing and closes. When the move is saved and the guest request fails the window
     * stays with [TourEditForm.timeSaved]; the tour then holds the new time, so the next Save sends only the guest.
     * The two requests run one after the other under one lock, each with its own key.
     */
    suspend fun confirmEdit() {
        val form = _extras.value.edit ?: return
        val start = current() ?: return
        val name = form.name.trim()
        val phone = readPhoneField(form.phone, start.guest?.phone_e164)
        if (form.guest && (name.isEmpty() || phone == null)) {
            _extras.update { e -> e.edit?.let { e.copy(edit = it.copy(nameMissing = name.isEmpty(), phoneError = if (phone == null) K.TOURS_PHONE_INVALID else null)) } ?: e }
            return
        }
        val starts = form.slot.startsAt()
        val giver = form.giverId?.takeIf { form.moves && mayChangeGiver && it != start.giver_staff_id }
        val moveChanged = form.moves && (starts != java.time.Instant.parse(start.starts_at) || giver != null)
        val guestChanged = form.guest && start.guest.let { g -> g != null && (g.name != name || g.phone_e164 != phone) }
        if (!moveChanged && !guestChanged) {
            closeEdit()
            return
        }
        if (!sending.tryLock()) return
        try {
            editState { it.copy(busy = true, error = null) }
            _extras.update { it.copy(error = null) }
            var tour = start
            if (moveChanged) {
                val body = MoveTourBody(starts_at = starts.toString(), giver_staff_id = giver, expected_version = start.version)
                try {
                    tour = request(moveIntent, body) { key -> api.moveTour(branchId, role, id, body, Mutation(key)) }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    editFailed(e)
                    return
                }
                editState { it.copy(timeSaved = true) }
            }
            if (guestChanged) {
                // The version is the one the move returned; after a conflict the tour was read again and `current()` is that one.
                val body = EditTourGuestBody(guest_name = name, guest_phone_e164 = phone!!, expected_version = tour.version)
                try {
                    request(guestIntent, body) { key -> api.editTourGuest(branchId, role, id, body, Mutation(key)) }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    editFailed(e)
                    return
                }
            }
            _extras.update { it.copy(edit = null) }
            Feedback.show(K.FEEDBACK_SAVED)
        } finally {
            editState { it.copy(busy = false) }
            sending.unlock()
        }
    }

    private fun editState(change: (TourEditForm) -> TourEditForm) = _extras.update { e -> e.edit?.let { e.copy(edit = change(it)) } ?: e }

    private suspend fun editFailed(e: Exception) {
        editState { it.copy(error = errorRef(e)) }
        if ((e as? ApiProblem)?.code == VERSION_CONFLICT || (e as? ApiProblem)?.code == "NOT_FOUND") {
            val before = current()
            read()
            val after = current()
            if (before != null && after != null && after.version > before.version) followTour(before, after)
        }
    }

    /** The edit window is open and the tour was read again, newer: the untouched fields follow it. */
    private suspend fun followTour(before: Tour, after: Tour) {
        val form = _extras.value.edit ?: return
        val followed = form.following(before, after, guestAllowed = editableOf(after).second)
        _extras.update { x -> x.edit?.let { x.copy(edit = followed) } ?: x }
        if (followed.slot != form.slot && followed.moves && mayChangeGiver) loadEditGivers()
    }

    // ---- marks

    /** Marks the guest came (true), did not come (false) or clears the mark (null). A no-show is not a cancellation (D401). */
    suspend fun setAttended(value: Boolean?) = mark(TourMark(setAttended = true, attended = value))

    suspend fun setJoined(value: Boolean) = mark(TourMark(joined = value))

    private suspend fun mark(mark: TourMark) {
        val tour = current() ?: return
        write(
            intent = markIntent, body = tour.version to mark,
            busy = { b -> _extras.update { it.copy(marking = b) } }, fail = { ref -> _extras.update { it.copy(error = ref) } },
            call = { key -> api.markTour(branchId, role, id, tour.version, mark, Mutation(key)) },
        ) {}
    }

    // ---- the shared write

    /**
     * One request under [intent]'s key: the key is kept after an answer that may have been lost (the same press again is
     * answered once by the server) and renewed otherwise. The answer is applied to the page; a failure is rethrown.
     */
    private suspend fun request(intent: WriteIntent, body: Any, call: suspend (key: String) -> Tour): Tour {
        try {
            val tour = call(intent.keyFor(body))
            intent.settle()
            applied(tour)
            return tour
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (!answerMayBeLost(e)) intent.settle()
            throw e
        }
    }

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
                request(intent, body, call)
                done()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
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
