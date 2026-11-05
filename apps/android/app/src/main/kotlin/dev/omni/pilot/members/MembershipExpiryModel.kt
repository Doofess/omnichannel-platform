package dev.omni.pilot.members

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.MembershipExpiryBody
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.setMembershipExpiry
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.ConfirmedWrite
import dev.omni.pilot.ui.Feedback
import java.time.LocalDate
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * What the membership-expiry window holds. [dateError] says the date is before today (the window stayed open past
 * midnight); [error] is an errorRef.
 */
data class MembershipExpiryState(
    val date: LocalDate,
    val none: Boolean = false,
    val reason: String = "",
    val reasonError: Boolean = false,
    val dateError: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val focusTick: Int = 0,
)

/**
 * A manager sets or removes the membership expiry (plan 38, D213, D335; port of the desktop `MembershipExpiryDialog`), with a
 * required reason. The day counts through its end and the date runs from [today] (Asia/Jerusalem) onward.
 *
 * - It opens on the current expiry when that is today or later; with none, or one that has already passed, it opens on today
 *   plus one month. The date is chosen once; a reload does not reset it.
 * - "No expiry" sends `expires_on: null`.
 * - A date before today at the press (a window left open over midnight) shows [MembershipExpiryState.dateError] and sends
 *   nothing.
 * - After a `VERSION_CONFLICT` [onConflict] reloads the page (true: fresh data arrived), the input stays, and the next press
 *   sends the reloaded version under a new key. The members list is told about the conflict as well.
 */
class MembershipExpiryModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    private val member: () -> Member?,
    onConflict: suspend () -> Boolean,
    newKey: () -> String = ::newIdempotencyKey,
    private val today: () -> LocalDate = { JerusalemTime.today() },
) {
    private val memberId: String = member()?.id.orEmpty()

    private val _state = MutableStateFlow(MembershipExpiryState(date = openingDate()))
    val state: StateFlow<MembershipExpiryState> = _state.asStateFlow()

    private val finished = AtomicBoolean(false)

    private val write = ConfirmedWrite(
        scope,
        prepare = ::prepare,
        send = { body, key -> api.setMembershipExpiry(acting.branchId, acting.role, memberId, body, Mutation(key)) },
        onSuccess = {
            finished.set(true)
            MemberChanges.changed(memberId)
            Feedback.show(K.FEEDBACK_MEMBERSHIP_EXPIRY)
        },
        onError = { e -> _state.update { it.copy(error = errorRef(e)) } },
        reload = reloadAndAnnounce(memberId, onConflict),
        onBusy = { busy -> _state.update { if (busy) it.copy(busy = true, error = null) else it.copy(busy = false) } },
        newKey = newKey,
        allowHeld = ::heldStillValid,
    )

    /**
     * A lost answer's body goes again as it was, without [prepare]. If its date has passed since (the retry came after
     * midnight in Israel), nothing is sent and the date field says so; the held key stays until the manager edits.
     */
    private fun heldStillValid(held: MembershipExpiryBody): Boolean {
        val date = held.expires_on?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: return true
        if (!date.isBefore(today())) return true
        _state.update { it.copy(dateError = true, focusTick = it.focusTick + 1) }
        return false
    }

    /** True once the write is done; the window closes from it. */
    val done: StateFlow<Boolean> get() = write.done

    /** True once the page no longer has the member: the window closes. */
    val gone: Boolean get() = member() == null

    /** The earliest date the expiry may have. */
    val minDate: LocalDate get() = today()

    private fun openingDate(): LocalDate {
        val now = today()
        val current = member()?.membership_expires_on?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
        return if (current != null && !current.isBefore(now)) current else now.plusMonths(1)
    }

    /** Checks the input and starts the write on the app scope, so it is announced even if the window has gone. */
    fun submit() = write.submit()

    /** As [submit], but waits for the outcome. True once it is written. */
    suspend fun confirm(): Boolean = write.confirm()

    private fun edit(change: (MembershipExpiryState) -> MembershipExpiryState) {
        _state.update(change)
        write.inputsChanged()
    }

    /** Moves the date by weeks and months, never before today. */
    fun step(weeks: Long, months: Long) = edit { it.copy(date = PackageRules.step(it.date, weeks, months, min = today()), dateError = false) }

    fun setNone(on: Boolean) = edit { it.copy(none = on, dateError = false) }

    fun setReason(text: String) = edit {
        val next = text.take(MEMBERSHIP_REASON_MAX)
        it.copy(reason = next, reasonError = if (next.isNotBlank()) false else it.reasonError)
    }

    /** The body to send, or null when the input is not complete (which then shows its red line) or the write is done. */
    private fun prepare(): MembershipExpiryBody? {
        if (finished.get()) return null
        val current = member() ?: return null
        val s = _state.value
        val reason = s.reason.trim()
        val dateBad = !s.none && s.date.isBefore(today())
        if (reason.isEmpty() || dateBad) {
            _state.update { it.copy(reasonError = reason.isEmpty(), dateError = dateBad, focusTick = it.focusTick + 1) }
            return null
        }
        return MembershipExpiryBody(expires_on = if (s.none) null else s.date.toString(), expected_version = current.version, reason = reason)
    }
}
