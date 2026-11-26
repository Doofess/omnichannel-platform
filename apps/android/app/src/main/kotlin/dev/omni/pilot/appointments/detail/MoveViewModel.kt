package dev.omni.pilot.appointments.detail

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.AvailabilityQuery
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.answerMayBeLost
import dev.omni.pilot.api.appointment
import dev.omni.pilot.api.availability
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.MoveBody
import dev.omni.pilot.api.model.OfferedStart
import dev.omni.pilot.api.model.OfferedStartState
import dev.omni.pilot.api.model.OverlapConflict
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.api.model.ProviderProviderProfileKind
import dev.omni.pilot.api.moveAppointment
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.providers
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.calendar.startsByDay
import dev.omni.pilot.members.candidates
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.Feedback
import java.time.Instant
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

/** The pop-up window the move is in, if any. */
sealed interface MoveStep {
    /** The first window: what is about to move. */
    data object Summary : MoveStep

    /** The member has an appointment then (D123): the clashes, and the token that confirms them. */
    data class Overlap(val conflicts: List<OverlapConflict>, val token: String) : MoveStep
}

/**
 * What the page changes: the time with the same provider, or the provider (a trainer hand-off, D136) at a new time.
 * [title] is the string key of the page's title (Title Case), [button] that of its button (sentence case).
 */
enum class MoveMode(val tag: String, val action: DetailAction, val title: String, val button: String) {
    Time("move", DetailAction.Move, K.APPOINTMENTS_MOVE_TITLE, K.APPOINTMENTS_MOVE_ACTION),
    Handoff("handoff", DetailAction.Handoff, K.HANDOFF_TITLE, K.HANDOFF_ACTION),
    ;

    /** The tag of the button that opens the page (on the appointment) and of the one that opens its confirm window. */
    val openTag: String get() = "$tag-open"
}

/**
 * What the move page shows. [starts] are the server's offered starts of the week on show ([shown]) by local day, [day]
 * the selected one and [chosen] the picked start. [reason] is what was typed (the request carries it trimmed).
 * [error] is an errorRef. The hand-off fields: [trainers] are the enabled trainers other than the current one
 * ([trainersLoaded] once read), [target] the one picked, [targetMissing] a press found none, [jumped] says the week shown
 * is the first with a published time and not this week, [noneSoon] that there is none in the coming month.
 */
data class MoveState(
    val loaded: Boolean = false,
    val appt: Appointment? = null,
    val gone: Boolean = false,
    val loadError: String? = null,
    val today: LocalDate = JerusalemTime.today(),
    val shown: LocalDate? = null,
    val day: LocalDate? = null,
    val starts: Map<LocalDate, List<OfferedStart>> = emptyMap(),
    val timesLoaded: Boolean = false,
    val chosen: OfferedStart? = null,
    val reason: String = "",
    val reasonMissing: Boolean = false,
    val timeMissing: Boolean = false,
    val confirm: MoveStep? = null,
    val busy: Boolean = false,
    val error: String? = null,
    val done: Appointment? = null,
    val trainers: List<Provider> = emptyList(),
    val trainersLoaded: Boolean = false,
    val target: Provider? = null,
    val targetMissing: Boolean = false,
    val jumped: Boolean = false,
    val noneSoon: Boolean = false,
) {
    /** The strip pages back only while the previous week still holds a day from today on. */
    val canPrev: Boolean get() = shown != null && JerusalemTime.weekOf(shown.minusDays(7)).last() >= today
}

/** The time was taken, or is no longer offered (Review Focus 2): the choice goes and the times are read again. */
private val SLOT_GONE = setOf("SLOT_GONE", "SLOT_UNAVAILABLE", "OUTSIDE_AVAILABILITY", "PROVIDER_UNAVAILABLE")
private const val OVERLAP = "MEMBER_OVERLAP_CONFIRMATION_REQUIRED"
private const val VERSION_CONFLICT = "VERSION_CONFLICT"

/** The longest move reason the server takes. */
const val MOVE_REASON_MAX = 500

/**
 * Moves an appointment to another time with the same provider, type and length (port of `MoveForm.tsx`). The reason is
 * required. Availability is asked with `exclude_appointment_id` (its own time counts as free) and without a member: a
 * moved session keeps its credit (D138), and the server still checks overlaps and hours on the move itself.
 *
 * One write is one user intent: its key is made when the confirm window opens and reused for every retry (a dropped
 * connection, a 5xx, OPERATION_IN_PROGRESS, a double tap; see [answerMayBeLost]). Any other answer from the server ends
 * the intent, so the next send (the overlap token, a new version) is a new one; so is a changed time or reason. After a VERSION_CONFLICT the appointment is read again, the
 * reason and time stay, and nothing is sent with the stale version.
 */
class MoveViewModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val id: String,
    val mode: MoveMode = MoveMode.Time,
    private val newKey: () -> String = ::newIdempotencyKey,
    private val today: () -> LocalDate = { JerusalemTime.today() },
) {
    private val branchId get() = acting.branchId
    private val role get() = acting.role

    private val _state = MutableStateFlow(MoveState(today = today()))
    val state: StateFlow<MoveState> = _state.asStateFlow()

    private val mutex = Mutex()
    private val timesGen = AtomicInteger()

    private var key: String? = null

    /** What [key] first went with: the same key must not carry another body (the server would answer IDEMPOTENCY_CONFLICT). */
    private var keyedBody: MoveBody? = null
    private var overlapToken: String? = null
    private var stale = false

    /** Reads the appointment, then the first week's times. */
    suspend fun load() {
        if (!readAppointment()) {
            _state.update { it.copy(loaded = true) }
            return
        }
        _state.update { it.copy(loaded = true, shown = it.shown ?: it.today) }
        if (mode == MoveMode.Handoff) {
            readTrainers()
        } else {
            readTimes()
        }
    }

    /**
     * Hand-off: the enabled trainers other than the current provider. No times are read until one is picked. A trainer
     * picked earlier who is no longer on the list (he got the session meanwhile, or was switched off) is dropped with his
     * times and the window. True when the list was read.
     */
    private suspend fun readTrainers(): Boolean {
        val appt = _state.value.appt ?: return false
        try {
            val all = api.providers(branchId, role, kind = "trainer")
            val trainers = candidates(all, ProviderProviderProfileKind.TRAINER, appt.provider.staff_id)
            val dropped = _state.value.target?.let { t -> trainers.none { it.id == t.id } } == true
            if (dropped) {
                reset()
                // A times read for him that is still out must not write after the drop.
                timesGen.incrementAndGet()
            }
            _state.update { cur ->
                val next = cur.copy(trainers = trainers, trainersLoaded = true, loadError = null)
                if (dropped) {
                    next.copy(
                        target = null, chosen = null, day = null, starts = emptyMap(), timesLoaded = false, timeMissing = false,
                        confirm = null, jumped = false, noneSoon = false,
                    )
                } else {
                    next
                }
            }
            return true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(loadError = errorRef(e)) }
            return false
        }
    }

    /**
     * After a version conflict the server's answer decides: the appointment, and for a hand-off the trainers too, are read
     * again. True when everything arrived; only then may the next press send.
     */
    private suspend fun refreshAfterConflict(): Boolean {
        if (!readAppointment()) return false
        if (mode == MoveMode.Handoff && !readTrainers()) return false
        stale = false
        return true
    }

    /**
     * Hand-off: picks the new trainer. The day, time and key go; the next 30 days are probed for the first week with a
     * published time (`jumped` when that is not this week, `noneSoon` when there is none), then that week is read.
     */
    suspend fun pickTrainer(id: String) {
        val s = _state.value
        val appt = s.appt ?: return
        val target = s.trainers.firstOrNull { it.id == id } ?: return
        reset()
        val mine = timesGen.incrementAndGet()
        _state.update {
            it.copy(
                target = target, targetMissing = false, day = null, chosen = null, timeMissing = false, confirm = null, error = null,
                starts = emptyMap(), timesLoaded = false, jumped = false, noneSoon = false, shown = it.today,
            )
        }
        var first: LocalDate? = null
        var probed = false
        try {
            val range = JerusalemTime.rangeOf(s.today, s.today.plusDays(29))
            val answer = api.availability(
                branchId, role,
                AvailabilityQuery(target.id, appt.type.id, range.from, range.to, durationMinutes = appt.duration_minutes),
            )
            if (mine != timesGen.get()) return
            first = published(answer.offered_starts.orEmpty()).map { JerusalemTime.localDate(it.starts_at) }.minOrNull()
            probed = true
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // The week read below says what went wrong.
        }
        _state.update { cur ->
            when {
                first == null -> cur.copy(noneSoon = probed)
                else -> cur.copy(shown = first, jumped = first !in JerusalemTime.weekOf(cur.today))
            }
        }
        readTimes()
    }

    private fun published(starts: List<OfferedStart>) = starts.filter { it.state == OfferedStartState.PUBLISHED_LOCKED }

    /** True when the appointment was read; a missing one becomes [MoveState.gone], another failure a message. */
    private suspend fun readAppointment(): Boolean {
        try {
            val appt = api.appointment(branchId, role, id)
            _state.update { it.copy(appt = appt, loadError = null) }
            return true
        } catch (e: CancellationException) {
            throw e
        } catch (e: ApiProblem) {
            if (e.code == "NOT_FOUND") _state.update { it.copy(gone = true, confirm = null) } else _state.update { it.copy(loadError = errorRef(e)) }
        } catch (e: Exception) {
            _state.update { it.copy(loadError = errorRef(e)) }
        }
        return false
    }

    suspend fun selectDay(day: LocalDate) {
        val inWeek = _state.value.shown?.let { day in JerusalemTime.weekOf(it) } == true
        reset()
        _state.update { it.copy(day = day, chosen = null, timeMissing = false, jumped = false, shown = if (inWeek) it.shown else day) }
        if (!inWeek) readTimes()
    }

    suspend fun prevWeek() = page(-7)

    suspend fun nextWeek() = page(7)

    private suspend fun page(delta: Long) {
        val shown = _state.value.shown ?: return
        reset()
        _state.update { it.copy(shown = shown.plusDays(delta), day = null, chosen = null, starts = emptyMap(), timesLoaded = false, jumped = false, noneSoon = false) }
        readTimes()
    }

    fun choose(s: OfferedStart) {
        reset()
        _state.update { it.copy(chosen = s, timeMissing = false) }
    }

    /** The reason is part of the move: another reason is another move, with a key of its own. */
    fun setReason(text: String) {
        val next = text.take(MOVE_REASON_MAX)
        if (next.trim() != _state.value.reason.trim()) reset()
        _state.update { it.copy(reason = next, reasonMissing = if (next.isNotBlank()) false else it.reasonMissing) }
    }

    /** What a first answer added to the request belongs to one move: any change of choice drops it. */
    private fun reset() {
        key = null
        keyedBody = null
        overlapToken = null
    }

    /** Reads the shown week. The chosen time stays only if the server still offers it. */
    private suspend fun readTimes() {
        val mine = timesGen.incrementAndGet()
        val s = _state.value
        val appt = s.appt
        val shown = s.shown
        if (appt == null || shown == null) return
        val handoff = mode == MoveMode.Handoff
        val target = s.target
        if (handoff && target == null) return
        val week = JerusalemTime.weekOf(shown)
        val range = JerusalemTime.rangeOf(week.first(), week.last())
        try {
            // A hand-off asks the new trainer, with no member and nothing excluded; only published time is offered.
            val query = if (handoff) {
                AvailabilityQuery(target!!.id, appt.type.id, range.from, range.to, durationMinutes = appt.duration_minutes)
            } else {
                AvailabilityQuery(
                    appt.provider.staff_id, appt.type.id, range.from, range.to,
                    durationMinutes = appt.duration_minutes, excludeAppointmentId = appt.id,
                )
            }
            val answer = api.availability(branchId, role, query)
            if (mine != timesGen.get()) return
            val offered = answer.offered_starts.orEmpty()
            val byDay = startsByDay(if (handoff) published(offered) else offered)
            _state.update { cur ->
                val day = cur.day ?: byDay.keys.minOrNull()
                val want = cur.chosen?.starts_at
                val chosen = want?.let { w -> byDay[day].orEmpty().firstOrNull { sameInstant(it.starts_at, w) } }
                cur.copy(
                    starts = byDay, day = day, chosen = chosen, timesLoaded = true,
                    confirm = if (chosen == null) null else cur.confirm,
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (mine == timesGen.get()) _state.update { it.copy(timesLoaded = true, error = errorRef(e)) }
        }
    }

    private fun sameInstant(a: String, b: String): Boolean =
        a == b || runCatching { Instant.parse(a) == Instant.parse(b) }.getOrDefault(false)

    // ---- confirm

    /** Opens the confirm window when a time is chosen and a reason typed; otherwise says what is missing. */
    fun openConfirm() {
        val s = _state.value
        if (s.appt == null) return
        val noTarget = mode == MoveMode.Handoff && s.target == null
        // Without a trainer there is no time to pick yet: only the trainer line is shown.
        val noTime = s.chosen == null && !noTarget
        val noReason = s.reason.isBlank()
        if (noTarget || noTime || noReason) {
            _state.update { it.copy(timeMissing = noTime, reasonMissing = noReason, targetMissing = noTarget) }
            return
        }
        reset()
        key = newKey()
        _state.update { it.copy(confirm = MoveStep.Summary, error = null, timeMissing = false, reasonMissing = false, targetMissing = false) }
    }

    fun dismissConfirm() {
        reset()
        _state.update { it.copy(confirm = null, error = null) }
    }

    /** Moves the appointment. A second press while the first is out does nothing. */
    suspend fun confirm() {
        if (_state.value.confirm != MoveStep.Summary) return
        send()
    }

    /** The member has an appointment then: moves anyway, with the server's token. */
    suspend fun confirmOverlap() {
        val step = _state.value.confirm as? MoveStep.Overlap ?: return
        overlapToken = step.token
        send()
    }

    private suspend fun send() {
        if (!mutex.tryLock()) return
        var again = false
        try {
            if (stale) {
                // The version we hold is known to be old. This press only reads the new one (busy, so nothing else is
                // pressed meanwhile) and shows it; sending is the next press, on what the person now sees.
                _state.update { it.copy(busy = true) }
                if (!refreshAfterConflict()) {
                    _state.update { it.copy(error = it.loadError ?: K.COMMON_NETWORK_ERROR) }
                } else {
                    // Nothing was sent: say the appointment changed, so the press does not look like it did nothing.
                    _state.update { it.copy(error = VERSION_CONFLICT) }
                    closeIfNotAllowed()
                }
                return
            }
            val s = _state.value
            val appt = s.appt ?: return
            val chosen = s.chosen ?: return
            val target = s.target
            if (mode == MoveMode.Handoff && target == null) return
            val reason = s.reason.trim()
            if (reason.isEmpty()) return
            val body = MoveBody(
                provider_staff_id = if (mode == MoveMode.Handoff) target?.id else null,
                starts_at = chosen.starts_at,
                expected_version = appt.version,
                confirmed = true,
                reason = reason,
                overlap_confirmation = overlapToken,
            )
            // A read between two tries (a screen made again) can bring another version: that is another body.
            if (keyedBody != null && keyedBody != body) key = newKey()
            val intent = key ?: newKey().also { key = it }
            keyedBody = body
            _state.update { it.copy(busy = true, error = null) }
            // The request is out: it runs to its answer even if the screen (and the scope it was launched from) is gone, so the
            // move and its note are announced either way.
            withContext(NonCancellable) {
                try {
                    val moved = api.moveAppointment(branchId, role, id, body, Mutation(intent))
                    key = null
                    keyedBody = null
                    overlapToken = null
                    _state.update { it.copy(done = moved, appt = moved, confirm = null) }
                    if (mode == MoveMode.Handoff) {
                        Feedback.show(K.FEEDBACK_HANDED_OFF, mapOf("name" to target?.display_name.orEmpty()))
                    } else {
                        Feedback.show(K.FEEDBACK_MOVED)
                    }
                    AppointmentChanges.changed(id)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    if (answerMayBeLost(e)) {
                        // The server may have done it without our hearing: the same key goes again and it answers once. The
                        // window stays open (a new press through openConfirm would mint a new key); nothing is read again.
                        _state.update { it.copy(error = errorRef(e)) }
                        return@withContext
                    }
                    key = newKey()
                    keyedBody = null
                    again = answered(e)
                }
            }
        } finally {
            _state.update { it.copy(busy = false) }
            mutex.unlock()
        }
        if (again) readTimes()
    }

    /** The appointment read again no longer allows this page's action: the window goes. */
    private fun closeIfNotAllowed() {
        val appt = _state.value.appt
        if (appt == null || mode.action !in appt.detailActions(acting.role, acting.staff)) _state.update { it.copy(confirm = null) }
    }

    /** What the server's answer [e] does to the window; true when the times must be read again. */
    private suspend fun answered(e: Exception): Boolean {
        val problem = e as? ApiProblem
        val code = problem?.code
        when {
            code == VERSION_CONFLICT -> {
                // Someone else changed it: read it again; the reason, the time and the window stay, and the next press
                // sends the new version.
                overlapToken = null
                stale = true
                _state.update { it.copy(error = errorRef(e), confirm = if (it.confirm == null) null else MoveStep.Summary) }
                if (refreshAfterConflict()) {
                    closeIfNotAllowed()
                    return true
                }
            }
            code in SLOT_GONE -> {
                reset()
                _state.update { it.copy(chosen = null, confirm = null, error = errorRef(e)) }
                return true
            }
            code == OVERLAP && problem?.overlapConfirmation != null ->
                _state.update { it.copy(confirm = MoveStep.Overlap(problem.conflicts, problem.overlapConfirmation), error = null) }
            code == "NOT_FOUND" -> _state.update { it.copy(gone = true, confirm = null) }
            else -> _state.update { it.copy(error = errorRef(e)) }
        }
        return false
    }
}
