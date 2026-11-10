package dev.omni.pilot.appointments.detail

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.staff.StaffPowers
import dev.omni.pilot.staff.mayHandoff
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.answerMayBeLost
import dev.omni.pilot.api.appointment
import dev.omni.pilot.api.appointmentContact
import dev.omni.pilot.api.cancelAppointment
import dev.omni.pilot.api.model.AppointmentAllowedAction
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.AppointmentColourSource
import dev.omni.pilot.api.model.AppointmentContact
import dev.omni.pilot.api.model.AppointmentCreditSource
import dev.omni.pilot.api.model.AppointmentProviderKind
import dev.omni.pilot.api.model.CancelBody
import dev.omni.pilot.api.model.CancelBodyNoChargeRequest
import dev.omni.pilot.api.model.Key
import dev.omni.pilot.api.myColours
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.preparedReminder
import dev.omni.pilot.api.setAppointmentColour
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.appointments.ColourOpen
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.requests.mayAskNoCharge
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.Feedback
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

sealed interface DetailState {
    data object Loading : DetailState

    data class Loaded(val appt: Appointment, val viewer: ActingRole) : DetailState

    /** The appointment does not exist or is not this account's to read (the same answer for both). */
    data object Gone : DetailState

    /** [error] is an errorRef. */
    data class Failed(val error: String) : DetailState
}

/** The buttons the page can show, in the order it shows them. Anything else the server lists has no button. */
enum class DetailAction { Contact, Reminder, Move, Handoff, Duration, Cancel }

/**
 * Only what the server lists for this viewer (ruling 11); unknown values are ignored. Handoff is a trainer's or a workout manager's (mayHandoff)
 * move of a trainer-provider session to another trainer, so it needs `move` too.
 */
fun Appointment.detailActions(viewer: ActingRole, powers: StaffPowers): List<DetailAction> {
    val allowed = allowed_actions
    return buildList {
        if (AppointmentAllowedAction.CONTACT in allowed) add(DetailAction.Contact)
        if (AppointmentAllowedAction.PREPARED_REMINDER in allowed) add(DetailAction.Reminder)
        if (AppointmentAllowedAction.MOVE in allowed) add(DetailAction.Move)
        if (mayHandoff(viewer, powers) &&
            provider.kind == AppointmentProviderKind.TRAINER && AppointmentAllowedAction.MOVE in allowed
        ) {
            add(DetailAction.Handoff)
        }
        if (AppointmentAllowedAction.DURATION in allowed) add(DetailAction.Duration)
        if (AppointmentAllowedAction.CANCEL in allowed) add(DetailAction.Cancel)
    }
}

/**
 * A workout, or a funded counselling meeting (a legacy meeting took nothing), can be returned on cancelling. A session a
 * manager booked without a workout has nothing to give back: the override is reversed instead (D138).
 */
fun Appointment.canReturnCredit(noChargeCancel: Boolean): Boolean {
    if (credit?.source == AppointmentCreditSource.MANAGER_OVERRIDE) return false
    return when (provider.kind) {
        AppointmentProviderKind.TRAINER -> noChargeCancel
        AppointmentProviderKind.CONSULTANT -> !unfunded_legacy
        else -> false
    }
}

/** The cancel window: what was typed, and what the server last said. [error] is an errorRef. */
data class CancelForm(
    val reason: String = "",
    val returnCredit: Boolean = true,
    /** "Ask to return the workout" (plan 34): the cancel is sent with a no-charge request that a manager decides. */
    val askNoCharge: Boolean = false,
    val reasonMissing: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
)

/**
 * What surrounds the appointment: the contact link (read when the server allows `contact`), the last action's error, the
 * reminder notes, the which-member question of a couple's reminder and the cancel window (non-null while it is open).
 */
data class DetailExtras(
    val contact: AppointmentContact? = null,
    val error: String? = null,
    /** WhatsApp was opened with the prepared text. Opening is not delivery. */
    val reminderOpened: Boolean = false,
    val whatsappMissing: Boolean = false,
    val choosing: Boolean = false,
    val cancel: CancelForm? = null,
    /** The length window, non-null while it is open. */
    val duration: DurationModel? = null,
    /** The colour window, non-null while it is open. */
    val colour: ColourOpen? = null,
)

/** The longest cancel reason the server takes. */
const val CANCEL_REASON_MAX = 500

private const val VERSION_CONFLICT = "VERSION_CONFLICT"

/**
 * One appointment with the actions the server allows this viewer (port of `AppointmentDetail.tsx` and `CancelSheet.tsx`).
 * Actions are suspend; each returns when its calls are done.
 *
 * Cancelling is one intent: its key is made when the window opens and reused for every retry after an answer that may
 * have been lost ([answerMayBeLost]: a dropped connection, a 5xx, OPERATION_IN_PROGRESS) or a double tap; another reason,
 * choice or version, or any other answer from the server, makes a new one. After a VERSION_CONFLICT the
 * appointment is read again and the typed reason stays; nothing is sent with the stale version.
 */
class AppointmentDetailViewModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val id: String,
    private val external: ExternalLinks,
    /** Outlives the screen: window submissions (length, colour) run here so leaving does not cancel them. */
    val scope: CoroutineScope,
    private val newKey: () -> String = ::newIdempotencyKey,
) {
    private val branchId get() = acting.branchId
    private val role get() = acting.role

    /** True when the acting role may choose to return a workout; otherwise a workout is never returned (D312). */
    val noChargeCancel: Boolean get() = acting.noChargeCancel

    /** The acting role's staff gates, for the buttons the page shows (hand-off). */
    val staff: StaffPowers get() = acting.staff

    /**
     * True when the cancel window offers "ask to return the workout": a package-funded trainer session, for a role that holds
     * `credits.request_no_charge` and lacks `credits.cancel_no_charge`.
     */
    val askNoChargeOffered: Boolean
        get() = (_state.value as? DetailState.Loaded)?.appt?.let { mayAskNoCharge(it, acting.powers) } ?: false

    private val _state = MutableStateFlow<DetailState>(DetailState.Loading)
    val state: StateFlow<DetailState> = _state.asStateFlow()

    private val _extras = MutableStateFlow(DetailExtras())
    val extras: StateFlow<DetailExtras> = _extras.asStateFlow()

    private val sending = Mutex()

    /** The key of the cancellation the open window stands for. */
    private var key: String? = null

    /** What [key] first went with: the same key must not carry another body (the server would answer IDEMPOTENCY_CONFLICT). */
    private var keyedBody: CancelBody? = null

    /** A conflict was answered and the appointment has not been read since: its version cannot be sent. */
    private var stale = false

    /** Reads the appointment (and the contact link when allowed). A failed read can be tried again by calling this again. */
    suspend fun load() {
        if (!read()) return
        val appt = (_state.value as? DetailState.Loaded)?.appt ?: return
        if (AppointmentAllowedAction.CONTACT in appt.allowed_actions && _extras.value.contact == null) {
            try {
                val contact = api.appointmentContact(branchId, role, id)
                _extras.update { it.copy(contact = contact) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // No link, no button: the rest of the page is unaffected.
            }
        }
    }

    /** Reads the appointment again whenever another screen changes it. Runs until cancelled. */
    suspend fun watch() {
        AppointmentChanges.events.collect { changed -> if (changed == id || changed == AppointmentChanges.ALL) read() }
    }

    /** True when the appointment was read. A failure keeps what is shown; with nothing shown it becomes the page. */
    private suspend fun read(): Boolean {
        try {
            val appt = api.appointment(branchId, role, id)
            _state.value = DetailState.Loaded(appt, role)
            stale = false
            return true
        } catch (e: CancellationException) {
            throw e
        } catch (e: ApiProblem) {
            if (e.code == "NOT_FOUND") {
                _state.value = DetailState.Gone
                _extras.update { it.copy(cancel = null, duration = null, colour = null) }
            } else if (_state.value !is DetailState.Loaded) {
                _state.value = DetailState.Failed(errorRef(e))
            }
        } catch (e: Exception) {
            if (_state.value !is DetailState.Loaded) _state.value = DetailState.Failed(errorRef(e))
        }
        return false
    }

    // ---- cancel

    /** Opens the cancel window; this cancellation now has its own key. */
    fun openCancel() {
        key = newKey()
        keyedBody = null
        _extras.update { it.copy(cancel = CancelForm(), error = null) }
    }

    fun closeCancel() {
        key = null
        keyedBody = null
        _extras.update { it.copy(cancel = null) }
    }

    fun setCancelReason(text: String) = edit { it.copy(reason = text.take(CANCEL_REASON_MAX), reasonMissing = if (text.isNotBlank()) false else it.reasonMissing) }

    fun setReturnCredit(on: Boolean) = edit { it.copy(returnCredit = on) }

    fun setAskNoCharge(on: Boolean) = edit { it.copy(askNoCharge = on) }

    /** Another reason or choice is another cancellation, with a key of its own. */
    private fun edit(change: (CancelForm) -> CancelForm) {
        val cur = _extras.value.cancel ?: CancelForm()
        val next = change(cur)
        if (next.reason.trim() != cur.reason.trim() || next.returnCredit != cur.returnCredit || next.askNoCharge != cur.askNoCharge) key = newKey()
        _extras.update { it.copy(cancel = next) }
    }

    /** Sets what was typed and cancels. */
    suspend fun cancel(reason: String, returnCredit: Boolean) {
        setCancelReason(reason)
        setReturnCredit(returnCredit)
        confirmCancel()
    }

    /** Cancels with what the window holds. A second press while the first is out does nothing; a blank reason sends nothing. */
    suspend fun confirmCancel() {
        if (!sending.tryLock()) return
        try {
            val form = _extras.value.cancel ?: return
            val trimmed = form.reason.trim()
            if (trimmed.isEmpty()) {
                updateForm { it.copy(reasonMissing = true) }
                return
            }
            if (stale && !read()) {
                // The version we hold is known to be old and the new one could not be read: do not send.
                if (_state.value is DetailState.Loaded) updateForm { it.copy(error = K.COMMON_NETWORK_ERROR) }
                return
            }
            val appt = (_state.value as? DetailState.Loaded)?.appt ?: return
            // Asking for the workout back is its own request: the cancel itself returns nothing (plan 34).
            val asking = form.askNoCharge && mayAskNoCharge(appt, acting.powers)
            val body = CancelBody(
                expected_version = appt.version,
                confirmed = true,
                reason = trimmed,
                no_charge_request = if (asking) CancelBodyNoChargeRequest(reason = trimmed) else null,
                return_credit = when {
                    asking -> false
                    appt.canReturnCredit(noChargeCancel) -> form.returnCredit
                    // The API wants return_credit on every trainer session; an override-funded one has nothing to give back (D142).
                    appt.provider.kind == AppointmentProviderKind.TRAINER -> false
                    else -> null
                },
            )
            // A read between two tries (another screen's change) can bring another version: that is another body.
            if (keyedBody != null && keyedBody != body) key = newKey()
            val intent = key ?: newKey().also { key = it }
            keyedBody = body
            updateForm { it.copy(busy = true, error = null) }
            try {
                val done = api.cancelAppointment(branchId, role, id, body, Mutation(intent))
                key = null
                keyedBody = null
                _state.value = DetailState.Loaded(done, role)
                _extras.update { it.copy(cancel = null) }
                Feedback.show(if (asking) K.FEEDBACK_CANCELLED_REQUESTED else K.FEEDBACK_CANCELLED)
                AppointmentChanges.changed(id)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (answerMayBeLost(e)) {
                    // The server may have done it without our hearing: the same key goes again and it answers once. The window
                    // stays open (a new press through openCancel would mint a new key) and nothing is read again.
                    updateForm { it.copy(error = errorRef(e)) }
                    return
                }
                key = newKey()
                keyedBody = null
                updateForm { it.copy(error = errorRef(e)) }
                if ((e as? ApiProblem)?.code == VERSION_CONFLICT) conflicted()
                else if ((e as? ApiProblem)?.code == "NOT_FOUND") read()
            }
        } finally {
            updateForm { it.copy(busy = false) }
            sending.unlock()
        }
    }

    /** Someone else changed the appointment: read it again, keep the window and the reason, close it if cancelling is over. */
    private suspend fun conflicted() {
        stale = true
        if (!read()) return
        val appt = (_state.value as? DetailState.Loaded)?.appt ?: return
        if (DetailAction.Cancel !in appt.detailActions(role, acting.staff)) {
            key = null
            _extras.update { it.copy(cancel = null, error = VERSION_CONFLICT) }
        }
    }

    private fun updateForm(change: (CancelForm) -> CancelForm) {
        _extras.update { e -> e.cancel?.let { e.copy(cancel = change(it)) } ?: e }
    }

    // ---- length

    /** Opens the length window on the appointment as read now. */
    fun openDuration() {
        val appt = (_state.value as? DetailState.Loaded)?.appt ?: return
        val model = DurationModel(
            api, acting, scope,
            appt = { (_state.value as? DetailState.Loaded)?.appt ?: appt },
            onConflict = { read() },
            newKey = newKey,
            onDone = { changed ->
                changed?.let { _state.value = DetailState.Loaded(it, role) }
                _extras.update { it.copy(duration = null) }
            },
        )
        _extras.update { it.copy(duration = model, error = null) }
    }

    fun closeDuration() = _extras.update { it.copy(duration = null) }

    // ---- colour

    private val colourOut = Mutex()

    /**
     * Opens the colour window. What "default" gives is the shown colour unless the viewer set one on this appointment; then
     * it is the type's, read once from the viewer's colours (best effort: on failure the window shows the plain default).
     */
    fun openColour() {
        val appt = (_state.value as? DetailState.Loaded)?.appt ?: return
        val own = appt.colour.source == AppointmentColourSource.APPOINTMENT
        _extras.update { it.copy(colour = ColourOpen(if (own) null else appt.colour.key), error = null) }
        if (!own) return
        scope.launch {
            val inherited = try {
                api.myColours().types.firstOrNull { it.appointment_type_id == appt.type.id }?.colour?.key
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            _extras.update { e -> if (e.colour == null) e else e.copy(colour = ColourOpen(inherited)) }
        }
    }

    fun closeColour() = _extras.update { it.copy(colour = null) }

    /**
     * Closes the window and sends the pick ([key] null = back to the default) on [scope], which outlives the screen. Colours
     * are private, so there is no branch, no acting role and no feedback; the appointment is read again on success and a
     * failure is the error banner. A pick while one is out waits for it, then is sent.
     */
    fun pickColour(key: Key?): Job? {
        _extras.update { it.copy(colour = null) }
        return scope.launch {
            // A pick while one is out waits its turn, so the last pick is the one the server ends on.
            colourOut.withLock {
                try {
                    api.setAppointmentColour(id, key)
                    AppointmentChanges.changed(id)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    _extras.update { it.copy(error = errorRef(e)) }
                }
            }
        }
    }

    // ---- reminder and contact

    /** The reminder button: a couple's appointment asks which member first, any other goes straight to WhatsApp. */
    suspend fun remind(language: String) {
        val appt = (_state.value as? DetailState.Loaded)?.appt ?: return
        if (appt.partner_member_id != null) {
            _extras.update { it.copy(choosing = true, error = null, whatsappMissing = false, reminderOpened = false) }
        } else {
            reminder(null, language)
        }
    }

    fun dismissChoosing() = _extras.update { it.copy(choosing = false) }

    /** Clears the notes (the missing-app banner, the error, the opened note). */
    fun dismissNotes() = _extras.update { it.copy(whatsappMissing = false, error = null, reminderOpened = false) }

    /**
     * Asks for the prepared WhatsApp text for [memberId] (a couple's chosen member; null otherwise) in [language] and opens
     * the link. Opening is not delivery: the note only says WhatsApp was opened.
     */
    suspend fun reminder(memberId: String?, language: String) {
        _extras.update { it.copy(choosing = false, error = null, whatsappMissing = false, reminderOpened = false) }
        try {
            val prepared = api.preparedReminder(branchId, role, id, language, memberId)
            open(prepared.whatsapp_url, reminder = true)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _extras.update { it.copy(error = errorRef(e)) }
        }
    }

    /** Opens the trainer's or the branch's WhatsApp chat. */
    suspend fun contact() {
        _extras.update { it.copy(error = null, whatsappMissing = false, reminderOpened = false) }
        try {
            val contact = _extras.value.contact ?: api.appointmentContact(branchId, role, id).also { c -> _extras.update { it.copy(contact = c) } }
            open(contact.whatsapp_url, reminder = false)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _extras.update { it.copy(error = errorRef(e)) }
        }
    }

    /** Only a secure link is handed on; one that no app takes shows the missing-app banner. */
    private fun open(url: String, reminder: Boolean) {
        if (!url.startsWith("https://")) {
            _extras.update { it.copy(error = K.COMMON_UNEXPECTED_ERROR) }
        } else if (external.open(url)) {
            _extras.update { it.copy(reminderOpened = reminder, whatsappMissing = false) }
        } else {
            _extras.update { it.copy(whatsappMissing = true, reminderOpened = false) }
        }
    }
}
