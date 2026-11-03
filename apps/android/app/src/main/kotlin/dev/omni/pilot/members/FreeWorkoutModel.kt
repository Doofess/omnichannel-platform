package dev.omni.pilot.members

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.giveFreeWorkout
import dev.omni.pilot.api.model.FreeWorkoutBody
import dev.omni.pilot.api.model.FreeWorkoutKind
import dev.omni.pilot.api.model.FreeWorkoutRequestBody
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.requestFreeWorkout
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.ConfirmedWrite
import dev.omni.pilot.ui.Feedback
import java.time.LocalDate
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * What the free-workout window holds. [kind] is `personal` or `couples`; [expiresOn] is meaningful only while [noExpiry] is
 * off (a giver's option; a request never carries an expiry). [confirming] is true while a giver's centred confirmation is
 * open. [error] is an errorRef. [focusTick] grows each time a press found something missing.
 */
data class FreeWorkoutState(
    val kind: String = "personal",
    val reason: String = "",
    val reasonError: Boolean = false,
    val noExpiry: Boolean = true,
    val expiresOn: LocalDate? = null,
    val expiryError: Boolean = false,
    val confirming: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val focusTick: Int = 0,
)

private const val REASON_MAX = 500
private const val COUPLE_REQUIRED = "COUPLE_REQUIRED"

/** What one send holds: who it is for, who else is touched, and the give or the request. Exactly one body is set. */
private class FreeWrite(val memberId: String, val partnerId: String?, val give: FreeWorkoutBody?, val ask: FreeWorkoutRequestBody?)

/**
 * A free workout from the member page (port of `FreeWorkoutDialog.tsx`, D308). A role with `credits.grant_free_workout`
 * ([gives]) gives it: the form's press only opens a centred confirmation naming the member, or both partners ([submit]),
 * and [confirm] sends it with the member's version. Any other role that may ask sends a request with no second window and no
 * expiry ([submit]). Neither depends on the member being active or having a trainer.
 *
 * The window is one intent ([ConfirmedWrite]): after a dropped connection another press resends the same body with the same
 * key; an edit, or any answer from the server, makes a new one. `VERSION_CONFLICT` reloads the page through [onConflict]; the
 * input stays and the next press sends the member's new version. `COUPLE_REQUIRED` (the pair was unlinked since the page was
 * read) shows its error, reloads the page and, when the member has no partner now, falls back to `personal`; the
 * confirmation then closes, so what will be sent is asked about again.
 */
class FreeWorkoutModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    private val member: () -> Member,
    private val onConflict: suspend () -> Boolean = { true },
    newKey: () -> String = ::newIdempotencyKey,
    private val today: LocalDate = JerusalemTime.today(),
) {
    /** Whether this role gives directly (otherwise it asks). */
    val gives: Boolean = acting.powers.giveFree

    /** The earliest expiry a giver may set. */
    val minDate: LocalDate get() = today

    private val _state = MutableStateFlow(FreeWorkoutState())
    val state: StateFlow<FreeWorkoutState> = _state.asStateFlow()

    private val write = ConfirmedWrite(
        scope,
        prepare = ::prepare,
        send = { w, key ->
            if (w.give != null) api.giveFreeWorkout(acting.branchId, acting.role, w.memberId, w.give, Mutation(key))
            else api.requestFreeWorkout(acting.branchId, acting.role, w.memberId, w.ask!!, Mutation(key))
        },
        onSuccess = { w ->
            if (w.give != null) {
                if (w.partnerId != null) MemberChanges.changed(w.memberId, w.partnerId) else MemberChanges.changed(w.memberId)
                Feedback.show(K.FEEDBACK_FREE_GIVEN)
            } else {
                Feedback.show(K.FEEDBACK_REQUEST_SENT)
            }
        },
        onError = { e ->
            _state.update { it.copy(error = errorRef(e)) }
            if (e is ApiProblem && e.code == COUPLE_REQUIRED) coupleGone()
        },
        reload = onConflict,
        onBusy = { busy -> _state.update { if (busy) it.copy(busy = true, error = null) else it.copy(busy = false) } },
        newKey = newKey,
    )

    /** True once the write is done; the window closes from it. */
    val done: StateFlow<Boolean> get() = write.done

    /** Whether the couples kind is offered: only while the member has a partner. */
    val canCouples: Boolean get() = member().partner != null

    private fun edit(change: (FreeWorkoutState) -> FreeWorkoutState) {
        _state.update(change)
        write.inputsChanged()
    }

    fun setKind(kind: String) {
        if (kind != "personal" && kind != "couples") return
        if (kind == "couples" && !canCouples) return
        edit { it.copy(kind = kind) }
    }

    fun setReason(text: String) = edit {
        val next = text.take(REASON_MAX)
        it.copy(reason = next, reasonError = if (next.isNotBlank()) false else it.reasonError)
    }

    /** Sets the expiry to [date], or to none when it is null. */
    fun setExpiry(date: LocalDate?) = edit { it.copy(noExpiry = date == null, expiresOn = date, expiryError = false) }

    fun setNoExpiry(on: Boolean) = edit { it.copy(noExpiry = on, expiresOn = if (on) it.expiresOn else it.expiresOn ?: today, expiryError = false) }

    fun stepExpiry(weeks: Long, months: Long) =
        edit { it.copy(expiresOn = PackageRules.step(it.expiresOn ?: today, weeks, months, min = today), expiryError = false) }

    /** Closes the confirmation and sends nothing. */
    fun dismissConfirming() = _state.update { it.copy(confirming = false) }

    /**
     * The form's press. A giver's opens the confirmation once the input is complete and sends nothing; an asker's sends the
     * request (on the app scope, so it is announced even if the window has gone).
     */
    fun submit() {
        if (!gives) {
            write.submit()
            return
        }
        if (checked() != null) _state.update { it.copy(confirming = true) }
    }

    /** A giver's press inside the confirmation: sends the give. */
    fun confirm() {
        if (gives && !_state.value.confirming) return
        write.submit()
    }

    /** The checked input, or null when something is missing (which then shows its red line). */
    private fun checked(): FreeWorkoutState? {
        val s = _state.value
        val reasonBad = s.reason.isBlank()
        val expiryBad = gives && !s.noExpiry && (s.expiresOn == null || s.expiresOn.isBefore(today))
        if (reasonBad || expiryBad) {
            _state.update { it.copy(reasonError = reasonBad, expiryError = expiryBad, focusTick = it.focusTick + 1) }
            return null
        }
        return s
    }

    private fun prepare(): FreeWrite? {
        val s = checked() ?: return null
        val current = member()
        val couples = s.kind == "couples" && current.partner != null
        val kind = if (couples) FreeWorkoutKind.couples else FreeWorkoutKind.personal
        val reason = s.reason.trim()
        if (!gives) return FreeWrite(current.id, null, null, FreeWorkoutRequestBody(kind, reason))
        val body = FreeWorkoutBody(
            kind = kind,
            reason = reason,
            expires_on = if (s.noExpiry) null else s.expiresOn.toString(),
            expected_member_version = current.version,
        )
        return FreeWrite(current.id, if (couples) current.partner?.member_id else null, body, null)
    }

    /** The pair was unlinked since the page was read: read it again; with no partner now, the kind falls back to personal. */
    private suspend fun coupleGone() {
        try {
            onConflict()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // The page keeps what it had; the error is already showing.
        }
        if (member().partner == null) {
            _state.update { if (it.kind == "couples") it.copy(kind = "personal", confirming = false) else it }
        }
    }
}
