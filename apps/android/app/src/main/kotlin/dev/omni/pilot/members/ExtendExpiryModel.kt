package dev.omni.pilot.members

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiNetworkError
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.extendPackageExpiry
import dev.omni.pilot.api.model.ExtendExpiryBody
import dev.omni.pilot.api.model.Package
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.Feedback
import java.time.LocalDate
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex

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

private const val VERSION_CONFLICT = "VERSION_CONFLICT"
private const val REASON_MAX = 500

/** Stands in for the expiry of a package that is not there; the window is closing then. */
private val NO_DATE: LocalDate = LocalDate.of(1970, 1, 1)

/**
 * A manager moves a package's expiry later, or removes it (port of `ExtendExpirySheet.tsx`, D115, D222, D244); the reason
 * is required (D238). [pkg] reads the package from the page's list by id, so the window always sees the latest version and
 * is [gone] once a reload no longer has it. The package's version goes with the request. After a `VERSION_CONFLICT`
 * [onConflict] reloads the page, the date and reason stay, and the next press sends the reloaded version with a new key.
 */
class ExtendExpiryModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    private val memberId: String,
    private val pkg: () -> Package?,
    private val onConflict: suspend () -> Unit,
    private val newKey: () -> String = ::newIdempotencyKey,
) {
    // The expiry the window opened with: it stands in when the package is momentarily unreadable.
    private val openedExpiry: LocalDate? = pkg()?.expires_on?.let { runCatching { LocalDate.parse(it) }.getOrNull() }

    private val _state = MutableStateFlow(ExtendExpiryState(date = (openedExpiry ?: NO_DATE).plusMonths(1)))
    val state: StateFlow<ExtendExpiryState> = _state.asStateFlow()
    private val sending = Mutex()

    private val submission = Submission(scope) { confirm() }

    /** True once the write is done; the window closes from it. */
    val done: StateFlow<Boolean> get() = submission.done

    /** Starts [confirm] on the app scope, so the write is announced even if the window has gone. */
    fun submit() = submission.submit()
    private var key: String = newKey()

    /** True once the page's list no longer has the package: the window closes. */
    val gone: Boolean get() = pkg() == null

    /** The earliest date the new expiry may have: the day after the package's current expiry. */
    val minDate: LocalDate
        get() = (pkg()?.expires_on?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: openedExpiry ?: NO_DATE).plusDays(1)

    private fun edit(change: (ExtendExpiryState) -> ExtendExpiryState) {
        _state.update(change)
        key = newKey()
    }

    fun stepExpiry(weeks: Long, months: Long) = edit { it.copy(date = PackageRules.step(it.date, weeks, months, min = minDate), dateError = false) }

    fun setNone(on: Boolean) = edit { it.copy(none = on, dateError = false) }

    fun setReason(text: String) = edit {
        val next = text.take(REASON_MAX)
        it.copy(reason = next, reasonError = if (next.isNotBlank()) false else it.reasonError)
    }

    /** Extends the expiry. True once it is done. A blank reason, or a date that is no longer after the expiry, sends nothing. */
    suspend fun confirm(): Boolean {
        if (!sending.tryLock()) return false
        try {
            val s = _state.value
            val current = pkg() ?: return false
            val reason = s.reason.trim()
            val dateBad = !s.none && s.date.isBefore(minDate)
            if (reason.isEmpty() || dateBad) {
                _state.update { it.copy(reasonError = reason.isEmpty(), dateError = dateBad, focusTick = it.focusTick + 1) }
                return false
            }
            val body = ExtendExpiryBody(
                expires_on = if (s.none) null else s.date.toString(),
                expected_version = current.version,
                reason = reason,
            )
            _state.update { it.copy(busy = true, error = null) }
            try {
                api.extendPackageExpiry(acting.branchId, acting.role, memberId, current.id, body, Mutation(key))
                key = newKey()
                MemberChanges.changed(memberId)
                Feedback.show(K.FEEDBACK_EXPIRY_EXTENDED)
                return true
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiNetworkError) {
                _state.update { it.copy(error = errorRef(e)) }
            } catch (e: Exception) {
                key = newKey()
                _state.update { it.copy(error = errorRef(e)) }
                if ((e as? ApiProblem)?.code == VERSION_CONFLICT) onConflict()
            }
            return false
        } finally {
            _state.update { it.copy(busy = false) }
            sending.unlock()
        }
    }
}
