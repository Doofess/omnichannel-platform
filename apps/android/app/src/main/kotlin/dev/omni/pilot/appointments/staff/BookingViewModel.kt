package dev.omni.pilot.appointments.staff

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiNetworkError
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.AvailabilityQuery
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.appointmentTypes
import dev.omni.pilot.api.availability
import dev.omni.pilot.api.book
import dev.omni.pilot.api.member
import dev.omni.pilot.api.members
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.AppointmentType
import dev.omni.pilot.api.model.AppointmentTypeKind
import dev.omni.pilot.api.model.BookBody
import dev.omni.pilot.api.model.BookBodyCreditOverride
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.MemberCredit
import dev.omni.pilot.api.model.OfferedStart
import dev.omni.pilot.api.model.OverlapConflict
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.providers
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.calendar.startsByDay
import dev.omni.pilot.members.ConsultantModel
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import java.time.Instant
import java.time.LocalDate
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext

/**
 * What the booking page opens with: the free-time tap's day, start (an ISO instant) and provider, or the member whose
 * page the Book button was pressed on ([member], an id); each may be absent.
 */
data class BookArgs(val day: LocalDate? = null, val start: String? = null, val provider: String? = null, val member: String? = null)

/** The pop-up window the booking is in, if any. */
sealed interface ConfirmStep {
    /** The first window: what is about to be booked. */
    data object Summary : ConfirmStep

    /** The member has an appointment then (D123): the clashes, and the token that confirms them. */
    data class Overlap(val conflicts: List<OverlapConflict>, val token: String) : ConfirmStep

    /** A counselling meeting with a consultant other than the member's regular [name]. */
    data class OtherConsultant(val name: String) : ConfirmStep

    /** A manager books without taking a session from the package: a reason is asked for. */
    data object Override : ConfirmStep
}

/** The time was taken, or is no longer offered (Review Focus 2): the choice goes and the times are read again. */
private val SLOT_GONE = setOf("SLOT_GONE", "SLOT_UNAVAILABLE", "OUTSIDE_AVAILABILITY", "PROVIDER_UNAVAILABLE")

/** A manager may book these without taking a session from the package; an expired package blocks everyone (D115, D138). */
private val FUNDING = setOf("NO_CREDIT", "PARTNER_NO_CREDIT")
private const val OVERLAP = "MEMBER_OVERLAP_CONFIRMATION_REQUIRED"
private const val OTHER_CONSULTANT = "CONSULTANT_CONFIRMATION_REQUIRED"

/** The longest override reason the server takes. */
const val OVERRIDE_REASON_MAX = 500

/**
 * What the staff booking form shows. [types] are the types this role may book on [provider]'s calendar; [providers] the
 * calendars it may book on. [starts] are the server's offered starts of the week on show ([shown]) by local day, [day] the
 * selected one and [chosen] the picked start. [reasons] are the availability answer's refusal codes for [member].
 * [error] is an errorRef (a message key or an error code); [canOverride] says the role may book without a credit.
 */
data class BookingState(
    val loaded: Boolean = false,
    val types: List<AppointmentType> = emptyList(),
    val type: AppointmentType? = null,
    val providers: List<Provider> = emptyList(),
    val provider: Provider? = null,
    val locked: Boolean = false,
    val member: Member? = null,
    /** The member who was picked before a type or provider change they no longer fit. */
    val dropped: Member? = null,
    val search: String = "",
    val results: List<Member> = emptyList(),
    val searched: Boolean = false,
    val searchError: String? = null,
    val today: LocalDate = JerusalemTime.today(),
    val shown: LocalDate? = null,
    val day: LocalDate? = null,
    val starts: Map<LocalDate, List<OfferedStart>> = emptyMap(),
    val timesLoaded: Boolean = false,
    val chosen: OfferedStart? = null,
    val reasons: List<String> = emptyList(),
    val canOverride: Boolean = false,
    val confirm: ConfirmStep? = null,
    val overrideReason: String = "",
    val reasonMissing: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val done: Appointment? = null,
    /** The change-consultant window, while open. */
    val consultant: ConsultantModel? = null,
    /** Why the consultants could not be read (an errorRef). */
    val consultantError: String? = null,
) {
    /** A counselling meeting for a member who has no consultant: one must be assigned first (D245). */
    val needsConsultant: Boolean get() =
        type?.kind == AppointmentTypeKind.CONSULTANT_MEETING && member != null && member.assigned_consultant == null

    /** A counselling meeting spends a counselling session; its refusals say so, never "workout". */
    val counselling: Boolean get() = type?.kind == AppointmentTypeKind.CONSULTANT_MEETING

    /** The member's sessions left for the chosen kind of type; null where the viewer may not see that figure. */
    val credit: MemberCredit? get() = member?.let {
        when (type?.kind) {
            AppointmentTypeKind.CONSULTANT_MEETING -> it.counselling_credit
            AppointmentTypeKind.TRAINER_SESSION -> it.credit
            AppointmentTypeKind.COUPLES_SESSION -> it.couples_credit
            else -> null
        }
    }

    /**
     * The picked member's name; both partners ("A + B") for a couples session, in the order the calendar list prints them:
     * the server stores the lower member id first, so the form reads the same whichever partner was picked.
     */
    val pickedName: String? get() = member?.let {
        val partner = it.partner
        if (type?.kind == AppointmentTypeKind.COUPLES_SESSION && partner != null) {
            listOf(it.id to it.display_name, partner.member_id to partner.display_name)
                .sortedBy { (id, _) -> id.lowercase() }.joinToString(" + ") { (_, name) -> name }
        } else {
            it.display_name
        }
    }

    /** Why [dropped] was dropped: not a couple (an unlinked member under a couples session), else not that trainer's trainee. */
    val droppedReason: String? get() = dropped?.let {
        if (type?.kind == AppointmentTypeKind.COUPLES_SESSION && it.couple_id == null) K.BOOKING_MEMBER_NOT_COUPLE else K.BOOKING_MEMBER_NOT_TRAINEE
    }

    /**
     * The refusals to show above the times (errorRefs): the server's reasons for this member, and for a role that cannot
     * override, a member at zero credit even when the server did not refuse (the same words as NO_CREDIT).
     */
    val notices: List<String> get() {
        val list = reasons.map { fundingRef(it, counselling) }.toMutableList()
        if (member != null && credit?.available == 0 && !canOverride && "NO_CREDIT" !in reasons) list += fundingRef("NO_CREDIT", counselling)
        return list
    }

    /** The strip pages back only while the previous week still holds a day from today on. */
    val canPrev: Boolean get() = shown != null && JerusalemTime.weekOf(shown.minusDays(7)).last() >= today
}

/** A counselling meeting spends a counselling session: its funding refusals say so. */
internal fun fundingRef(code: String, counselling: Boolean): String = when {
    counselling && code == "NO_CREDIT" -> K.BOOKING_NO_COUNSELLING
    counselling && code == "PACKAGE_EXPIRED" -> K.BOOKING_COUNSELLING_EXPIRED
    else -> code
}

/**
 * The staff booking form (port of `BookingForm.tsx`): type, provider, member, day and time, then a confirm window that
 * may turn into an overlap, other-consultant or override window. Actions are suspend; each returns when its loads are done.
 *
 * One write is one user intent: its key is made when the confirm window opens and reused for every retry (a dropped
 * connection, a double tap). Any answer from the server ends the intent, so the next send (the overlap token, the other
 * consultant flag, the override reason) is a new one; so is a changed reason.
 */
class BookingViewModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val args: BookArgs = BookArgs(),
    private val scope: CoroutineScope,
    private val newKey: () -> String = ::newIdempotencyKey,
    private val today: () -> LocalDate = { JerusalemTime.today() },
    private val debounceMs: Long = 300,
) {
    private val role: ActingRole get() = acting.role

    private val _state = MutableStateFlow(BookingState(canOverride = acting.role == ActingRole.manager, today = today()))
    val state: StateFlow<BookingState> = _state.asStateFlow()

    private val mutex = Mutex()
    private val searchGen = AtomicInteger()
    private val timesGen = AtomicInteger()
    private var ownStaffId: String? = null
    private var allTypes: List<AppointmentType> = emptyList()

    /** The start the page opened with; chosen once the times say it is still offered. */
    private var presetStart: String? = args.start

    /** The key of the booking the open window stands for. */
    private var key: String? = null

    // What a first answer added to the body. It belongs to one booking: any change of choice drops it.
    private var overlapToken: String? = null
    private var otherConfirmed = false
    private var reason: String? = null

    /** True once a load has succeeded: a second call (the screen is set again after a rotation) must not wipe the choices. */
    private var loadedOnce = false

    /**
     * Reads the types and providers, settles type and provider, then the week's times and the first member list. Runs to
     * the end once: a call that is cancelled (the screen left while it was out) or fails runs again next time, one after
     * a success keeps every choice and only reads the times again when a read of them was cut off (a rotation while
     * paging the week).
     */
    suspend fun load() {
        if (loadedOnce) {
            if (!_state.value.timesLoaded) readTimes()
            return
        }
        try {
            ownStaffId = acting.ownStaffId()
            allTypes = api.appointmentTypes(acting.branchId, role)
            val locked = role == ActingRole.trainer
            // A trainer is only ever themselves, so the provider list is not asked for.
            val all = if (locked) {
                ownStaffId?.let { listOf(standInProvider(it, acting.branchId, acting.ownName().orEmpty())) }.orEmpty()
            } else {
                api.providers(acting.branchId, role, kind = if (role == ActingRole.receptionist) "consultant" else null)
            }
            val choices = providerChoices(role, all, ownStaffId, acting.branchId)
            // The member page's Book button (BookingForm.tsx:146-197): the member is read, and their own trainer, then their
            // consultant (D245, the receptionist case), is the provider when this role may book on that calendar.
            val preset = args.member?.let { api.member(acting.branchId, role, it) }
            val provider = if (locked) {
                choices.firstOrNull()
            } else {
                choices.firstOrNull { it.id == args.provider }
                    ?: preset?.assigned_trainer?.let { t -> choices.firstOrNull { it.id == t.staff_id } }
                    ?: preset?.assigned_consultant?.let { c -> choices.firstOrNull { it.id == c.staff_id } }
                    ?: choices.firstOrNull { it.id == ownStaffId }
                    ?: choices.firstOrNull()
            }
            val types = typesFor(provider)
            val day = args.day ?: args.start?.let { runCatching { JerusalemTime.localDate(it) }.getOrNull() }
            _state.update {
                val settled = it.copy(
                    providers = choices, provider = provider, locked = locked, types = types, type = defaultType(types),
                    shown = day ?: it.today, day = day, loaded = true, error = null,
                )
                // Picked once the type and provider have settled, and only when bookable and fitting them (D098).
                if (preset != null && preset.bookable && fits(preset, settled)) settled.copy(member = preset) else settled
            }
            refreshResults()
            loadedOnce = readTimes()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(loaded = true, error = errorRef(e)) }
        }
    }

    /** The enabled types this role may book on [provider]'s calendar, in the order the calendar's free time uses. */
    private fun typesFor(provider: Provider?): List<AppointmentType> =
        typesForRole(allTypes, role, providerKindFor(role, provider, ownStaffId), couples = true)
            .sortedWith(compareBy({ it.name_he }, { it.id }))

    /** A couples session is never the default: the first other type by name, couples only when it is the only one. */
    private fun defaultType(types: List<AppointmentType>): AppointmentType? =
        types.firstOrNull { it.kind != AppointmentTypeKind.COUPLES_SESSION } ?: types.firstOrNull()

    suspend fun setType(id: String) {
        val s = _state.value
        val type = s.types.firstOrNull { it.id == id } ?: return
        if (type.id == s.type?.id) return
        changed { it.copy(type = type) }
    }

    suspend fun setProvider(id: String) {
        val s = _state.value
        if (s.locked) return
        val provider = s.providers.firstOrNull { it.id == id } ?: return
        if (provider.id == s.provider?.id) return
        val types = typesFor(provider)
        changed { it.copy(provider = provider, types = types, type = types.firstOrNull { t -> t.id == it.type?.id } ?: defaultType(types)) }
    }

    /** A type or provider change: the time goes, a member who no longer fits is dropped, the lists are read again. */
    private suspend fun changed(update: (BookingState) -> BookingState) {
        resetExtras()
        _state.update { cur ->
            val next = update(cur).copy(chosen = null, confirm = null, error = null, consultantError = null)
            // A pick that no longer fits is dropped; a dropped one that fits again is put back (BookingForm.tsx:179-180).
            val m = next.member ?: next.dropped
            when {
                m == null -> next
                fits(m, next) -> next.copy(member = m, dropped = null)
                else -> next.copy(member = null, dropped = m)
            }
        }
        refreshResults()
        readTimes()
    }

    /** A trainer session is for the provider's own trainees, a couples session for a linked trainee; a consultant meeting takes any member. */
    private fun fits(m: Member, s: BookingState): Boolean = when (s.type?.kind) {
        AppointmentTypeKind.TRAINER_SESSION -> m.assigned_trainer?.staff_id == s.provider?.id
        AppointmentTypeKind.COUPLES_SESSION -> m.couple_id != null && m.assigned_trainer?.staff_id == s.provider?.id
        else -> true
    }

    /** Types [text] into the search; the list follows 300 ms after the last key. A newer key supersedes this call. */
    suspend fun search(text: String) {
        val mine = searchGen.incrementAndGet()
        _state.update { it.copy(search = text) }
        if (debounceMs > 0) delay(debounceMs)
        if (mine != searchGen.get()) return
        queryMembers(mine)
    }

    private suspend fun refreshResults() = queryMembers(searchGen.incrementAndGet())

    private suspend fun queryMembers(mine: Int) {
        val s = _state.value
        val provider = s.provider ?: return
        val trainerFilter = if (s.type?.kind == AppointmentTypeKind.TRAINER_SESSION || s.type?.kind == AppointmentTypeKind.COUPLES_SESSION) provider.id else null
        val term = s.search.trim().ifEmpty { null }
        try {
            val page = api.members(acting.branchId, role, term, trainerFilter, null)
            if (mine == searchGen.get()) _state.update { it.copy(results = page.data, searched = true, searchError = null) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (mine == searchGen.get()) _state.update { it.copy(searchError = errorRef(e)) }
        }
    }

    /** Picks the member to book for. An inactive member cannot be picked (D098), nor an unlinked one for a couples session. */
    suspend fun pickMember(m: Member) {
        if (!m.bookable) return
        if (_state.value.type?.kind == AppointmentTypeKind.COUPLES_SESSION && m.couple_id == null) return
        resetExtras()
        _state.update { it.copy(member = m, dropped = null, confirm = null, error = null) }
        readTimes()
    }

    /** Back to the search; the list shows again. */
    fun changeMember() {
        resetExtras()
        _state.update { it.copy(member = null, dropped = null, reasons = emptyList(), confirm = null, consultant = null, consultantError = null) }
    }

    /** Opens the change-consultant window with the consultant providers; a failed read shows the error and opens nothing. */
    suspend fun openConsultant() {
        val s = _state.value
        val picked = s.member
        if (picked == null || s.consultant != null) return
        try {
            val providers = api.providers(acting.branchId, role, kind = "consultant")
            // Looked at again after the read: a second tap that came meanwhile may have built the window, or the pick changed.
            var model: ConsultantModel? = null
            _state.update { cur ->
                if (cur.consultant != null || cur.member?.id != picked.id) {
                    cur
                } else {
                    val built = model ?: ConsultantModel(api, acting, scope, { _state.value.member ?: picked }, providers, ::rereadMember, newKey).also { model = it }
                    cur.copy(consultant = built, consultantError = null)
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(consultantError = errorRef(e)) }
        }
    }

    fun closeConsultant() {
        _state.update { it.copy(consultant = null) }
    }

    /**
     * The consultant was assigned: the window closes, the member, the form's own member list (so a re-pick shows the
     * assignment) and the times are read again. The chosen provider does not change.
     */
    suspend fun consultantDone() {
        closeConsultant()
        rereadMember()
        refreshResults()
        readTimes()
    }

    /** Replaces the pick with a fresh read (best effort: a failed read keeps the old one). True when the fresh read arrived. */
    private suspend fun rereadMember(): Boolean {
        val current = _state.value.member ?: return false
        try {
            val fresh = api.member(acting.branchId, role, current.id)
            _state.update { if (it.member?.id == fresh.id) it.copy(member = fresh) else it }
            return true
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            return false
        }
    }

    suspend fun selectDay(day: LocalDate) {
        val inWeek = _state.value.shown?.let { day in JerusalemTime.weekOf(it) } == true
        resetExtras()
        _state.update { it.copy(day = day, chosen = null, shown = if (inWeek) it.shown else day) }
        if (!inWeek) readTimes()
    }

    suspend fun prevWeek() = page(-7)

    suspend fun nextWeek() = page(7)

    private suspend fun page(delta: Long) {
        val shown = _state.value.shown ?: return
        resetExtras()
        _state.update { it.copy(shown = shown.plusDays(delta), day = null, chosen = null, starts = emptyMap(), timesLoaded = false) }
        readTimes()
    }

    fun choose(s: OfferedStart) {
        resetExtras()
        _state.update { it.copy(chosen = s) }
    }

    /** Reads the shown week: with the member's id once one is picked, so times the member cannot pay for are left out. */
    private suspend fun readTimes(): Boolean {
        val mine = timesGen.incrementAndGet()
        val s = _state.value
        val provider = s.provider
        val type = s.type
        val shown = s.shown
        if (provider == null || type == null || shown == null) return true
        val week = JerusalemTime.weekOf(shown)
        val range = JerusalemTime.rangeOf(week.first(), week.last())
        try {
            var answer = api.availability(
                acting.branchId, role,
                AvailabilityQuery(provider.id, type.id, range.from, range.to, memberId = s.member?.id),
            )
            val reasons = if (s.member != null) answer.eligibility.reason_codes else emptyList()
            // With member_id the server leaves out every time an unfunded member cannot pay. A manager may still book by
            // override, so the manager picks from the provider's own free time and the override follows from NO_CREDIT.
            if (s.member != null && role == ActingRole.manager && reasons.any { it in FUNDING }) {
                answer = api.availability(acting.branchId, role, AvailabilityQuery(provider.id, type.id, range.from, range.to))
            }
            if (mine != timesGen.get()) return true
            val byDay = startsByDay(answer.offered_starts.orEmpty())
            val preset = presetStart
            presetStart = null
            _state.update { cur ->
                val day = cur.day ?: byDay.keys.minOrNull()
                // A time that is not offered (any more) is not selected, whether it came from the tap or from before a reload.
                val want = preset ?: cur.chosen?.starts_at
                val chosen = want?.let { w -> byDay[day].orEmpty().firstOrNull { sameInstant(it.starts_at, w) } }
                cur.copy(starts = byDay, day = day, chosen = chosen, reasons = reasons, timesLoaded = true)
            }
            return true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (mine == timesGen.get()) _state.update { it.copy(timesLoaded = true, error = errorRef(e)) }
            return false
        }
    }

    private fun sameInstant(a: String, b: String): Boolean =
        a == b || runCatching { Instant.parse(a) == Instant.parse(b) }.getOrDefault(false)

    // ---- confirm

    /** Opens the first window for the chosen time; this booking now has its own key. */
    fun openConfirm() {
        val s = _state.value
        if (s.member == null || s.chosen == null || s.provider == null || s.type == null) return
        resetExtras()
        key = newKey()
        _state.update { it.copy(confirm = ConfirmStep.Summary, error = null, reasonMissing = false) }
    }

    /** Closes the window. From the override window it goes back to the first one without the reason. */
    fun dismissConfirm() {
        if (_state.value.confirm == ConfirmStep.Override) {
            reason = null
            _state.update { it.copy(confirm = ConfirmStep.Summary, overrideReason = "", reasonMissing = false, error = null) }
        } else {
            resetExtras()
            key = null
            _state.update { it.copy(confirm = null, error = null) }
        }
    }

    /** Books the chosen time. A second press while the first is out does nothing. */
    suspend fun confirm() {
        if (_state.value.confirm != ConfirmStep.Summary) return
        send()
    }

    /** The member has an appointment then: books anyway, with the server's token. */
    suspend fun confirmOverlap() {
        val step = _state.value.confirm as? ConfirmStep.Overlap ?: return
        overlapToken = step.token
        send()
    }

    /** A consultant other than the member's regular one: books anyway. */
    suspend fun confirmOtherConsultant() {
        if (_state.value.confirm !is ConfirmStep.OtherConsultant) return
        otherConfirmed = true
        send()
    }

    /** The reason is part of the booking: another reason is another booking, with a key of its own. */
    fun setOverrideReason(text: String) {
        val next = text.take(OVERRIDE_REASON_MAX)
        if (next == _state.value.overrideReason) return
        key = newKey()
        _state.update { it.copy(overrideReason = next, reasonMissing = if (next.isNotBlank()) false else it.reasonMissing) }
    }

    /** Books without taking a session from the package. A blank reason sends nothing. */
    suspend fun confirmOverride() {
        if (_state.value.confirm != ConfirmStep.Override) return
        val trimmed = _state.value.overrideReason.trim()
        if (trimmed.isEmpty()) {
            _state.update { it.copy(reasonMissing = true) }
            return
        }
        reason = trimmed
        send()
    }

    private fun resetExtras() {
        overlapToken = null
        otherConfirmed = false
        reason = null
        key = null
    }

    private suspend fun send() {
        if (!mutex.tryLock()) return
        var reload = false
        try {
            val s = _state.value
            val provider = s.provider ?: return
            val member = s.member ?: return
            val type = s.type ?: return
            val chosen = s.chosen ?: return
            val intent = key ?: newKey().also { key = it }
            val body = BookBody(
                member_id = member.id,
                provider_staff_id = provider.id,
                appointment_type_id = type.id,
                starts_at = chosen.starts_at,
                credit_override = reason?.let { BookBodyCreditOverride(it) },
                overlap_confirmation = overlapToken,
                other_consultant_confirmed = if (otherConfirmed) true else null,
            )
            _state.update { it.copy(busy = true, error = null) }
            // The request is out: it runs to its answer even if the screen (and the scope it was launched from) is gone, so the
            // booking is announced either way.
            withContext(NonCancellable) {
                try {
                    val booked = api.book(acting.branchId, role, body, Mutation(intent))
                    key = null
                    _state.update { it.copy(done = booked, confirm = null) }
                    AppointmentChanges.changed(booked.id)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: ApiNetworkError) {
                    // The server may not have heard: the same key goes again and it answers once.
                    _state.update { it.copy(error = errorRef(e)) }
                } catch (e: Exception) {
                    key = newKey()
                    reload = answered(e)
                }
            }
        } finally {
            _state.update { it.copy(busy = false) }
            mutex.unlock()
        }
        if (reload) readTimes()
    }

    /** What the server's answer [e] does to the window; true when the times must be read again. */
    private fun answered(e: Exception): Boolean {
        val problem = e as? ApiProblem
        val code = problem?.code
        val counselling = _state.value.counselling
        when {
            code in SLOT_GONE -> {
                resetExtras()
                _state.update { it.copy(chosen = null, confirm = null, overrideReason = "", error = errorRef(e)) }
                return true
            }
            code == OVERLAP && problem?.overlapConfirmation != null -> {
                _state.update { it.copy(confirm = ConfirmStep.Overlap(problem.conflicts, problem.overlapConfirmation), error = null) }
            }
            code == OTHER_CONSULTANT -> {
                val name = problem?.assignedConsultant?.displayName ?: _state.value.member?.assigned_consultant?.display_name.orEmpty()
                _state.update { it.copy(confirm = ConfirmStep.OtherConsultant(name), error = null) }
            }
            code != null && code in FUNDING && role == ActingRole.manager -> {
                // The override window replaces an Overlap one; the overlap token stays for the resend.
                _state.update { it.copy(confirm = ConfirmStep.Override, reasonMissing = false, error = fundingRef(code, counselling)) }
            }
            else -> _state.update { it.copy(error = if (code != null) fundingRef(code, counselling) else errorRef(e)) }
        }
        return false
    }
}
