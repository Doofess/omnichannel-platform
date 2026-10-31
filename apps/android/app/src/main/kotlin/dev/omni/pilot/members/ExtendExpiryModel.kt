package dev.omni.pilot.members

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.extendPackageExpiry
import dev.omni.pilot.api.model.ExtendExpiryBody
import dev.omni.pilot.api.model.Package
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.ConfirmedWrite
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.WriteOutcome
import java.time.LocalDate
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** What the extend window holds. [error] is an errorRef; [dateError] says the date is no longer after the expiry. */
data class ExtendExpiryState(
    val date: LocalDate,
    val none: Boolean = false,
    val reason: String = "",
    val reasonError: Boolean = false,
    val dateError: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val focusTick: Int = 0,
)

private const val REASON_MAX = 500

/** What one send holds: the package it extends and the request, with the package's version as it was read at the press. */
private class ExtendWrite(val packageId: String, val request: ExtendExpiryBody)

/** Stands in for the expiry of a package that is not there; the window is closing then. */
private val NO_DATE: LocalDate = LocalDate.of(1970, 1, 1)

/**
 * A manager moves a package's expiry later, or removes it (port of `ExtendExpirySheet.tsx`, D115, D222, D244); the reason
 * is required (D238). [pkg] reads the package from the page's list by id, so the window always sees the latest version and
 * is [gone] once a reload no longer has it. The package's version goes with the request. After a `VERSION_CONFLICT`
 * [onConflict] reloads the page, the date and reason stay, and once it returned the next press sends the reloaded version
 * with a new key (one that threw leaves the write blocked, see [ConfirmedWrite]).
 */
class ExtendExpiryModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    private val memberId: String,
    private val pkg: () -> Package?,
    private val onConflict: suspend () -> Unit,
    newKey: () -> String = ::newIdempotencyKey,
) {
    // The expiry the window opened with: it stands in when the package is momentarily unreadable.
    private val openedExpiry: LocalDate? = pkg()?.expires_on?.let { runCatching { LocalDate.parse(it) }.getOrNull() }

    private val _state = MutableStateFlow(ExtendExpiryState(date = (openedExpiry ?: NO_DATE).plusMonths(1)))
    val state: StateFlow<ExtendExpiryState> = _state.asStateFlow()

    private val write = ConfirmedWrite<ExtendWrite>(
        scope,
        send = { w, key -> api.extendPackageExpiry(acting.branchId, acting.role, memberId, w.packageId, w.request, Mutation(key)) },
        newKey = newKey,
        onBusy = ::showBusy,
        onOutcome = ::outcome,
    )

    /** True once the write is done; the window closes from it. */
    val done: StateFlow<Boolean> get() = write.done

    /** Checks the input and starts the write on the app scope, so it is announced even if the window has gone. */
    fun submit() {
        prepare()?.let(write::submit)
    }

    /** True once the page's list no longer has the package: the window closes. */
    val gone: Boolean get() = pkg() == null

    /** The earliest date the new expiry may have: the day after the package's current expiry. */
    val minDate: LocalDate
        get() = (pkg()?.expires_on?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: openedExpiry ?: NO_DATE).plusDays(1)

    private fun edit(change: (ExtendExpiryState) -> ExtendExpiryState) {
        _state.update(change)
        write.inputsChanged()
    }

    fun stepExpiry(weeks: Long, months: Long) = edit { it.copy(date = PackageRules.step(it.date, weeks, months, min = minDate), dateError = false) }

    fun setNone(on: Boolean) = edit { it.copy(none = on, dateError = false) }

    fun setReason(text: String) = edit {
        val next = text.take(REASON_MAX)
        it.copy(reason = next, reasonError = if (next.isNotBlank()) false else it.reasonError)
    }

    /** Extends the expiry. True once it is done. A blank reason, or a date that is no longer after the expiry, sends nothing. */
    suspend fun confirm(): Boolean = prepare()?.let { write.run(it) } == WriteOutcome.Success

    private fun showBusy(busy: Boolean) = _state.update { if (busy) it.copy(busy = true, error = null) else it.copy(busy = false) }

    /** The write to send, or null when one is out or the input is not complete (which then shows its red line). */
    private fun prepare(): ExtendWrite? {
        if (!write.ready) return null
        val s = _state.value
        val current = pkg() ?: return null
        val reason = s.reason.trim()
        val dateBad = !s.none && s.date.isBefore(minDate)
        if (reason.isEmpty() || dateBad) {
            _state.update { it.copy(reasonError = reason.isEmpty(), dateError = dateBad, focusTick = it.focusTick + 1) }
            return null
        }
        val body = ExtendExpiryBody(
            expires_on = if (s.none) null else s.date.toString(),
            expected_version = current.version,
            reason = reason,
        )
        return ExtendWrite(current.id, body)
    }

    private suspend fun outcome(w: ExtendWrite, outcome: WriteOutcome) {
        when (outcome) {
            WriteOutcome.Success -> {
                MemberChanges.changed(memberId)
                Feedback.show(K.FEEDBACK_EXPIRY_EXTENDED)
            }
            is WriteOutcome.Failed -> _state.update { it.copy(error = errorRef(outcome.error)) }
            is WriteOutcome.Conflict -> {
                _state.update { it.copy(error = errorRef(outcome.error)) }
                write.reloadAfterConflict(onConflict)
            }
        }
    }
}
