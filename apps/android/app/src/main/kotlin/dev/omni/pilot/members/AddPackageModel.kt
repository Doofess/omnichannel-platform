package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.createPackage
import dev.omni.pilot.api.model.CreatePackageBody
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.PackageKindInput
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.calendar.JerusalemTime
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

/**
 * What the add-package window holds. [kind] is `personal`, `couples` or `counselling`; [count] and [price] are what was
 * typed. [error] is an errorRef. [focusTick] grows each time a press found something missing, so the window moves focus.
 */
data class AddPackageState(
    val kind: String,
    val count: String = "",
    val price: String = "",
    val expiry: LocalDate,
    val noExpiry: Boolean = false,
    val trainerId: String? = null,
    val countError: Boolean = false,
    val priceError: Boolean = false,
    val trainerError: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val focusTick: Int = 0,
)

private const val COUNT_CHARS = 4
private const val PRICE_CHARS = 9

/** What one send holds: the member it is for, the partner a couples package also touches, and the request itself. */
private class PackageWrite(val memberId: String, val partnerId: String?, val request: CreatePackageBody)

/**
 * Entering a package (port of `AddPackageSheet.tsx`, D101, D244): a count of 1 to 200, an expiry (default one year, D161,
 * or none), an optional price per unit typed in shekels and sent as agorot. A member with a live partner can get a couples
 * package, which credits both partners. A personal package for a member with no trainer needs the first trainer. A press
 * with something missing shows a red line under the field and sends nothing (D238).
 *
 * The window is one intent ([ConfirmedWrite]): its key is made when it opens and reused, with the same body, for every retry
 * after a dropped connection; another pick or typed value, or any answer from the server, makes a new one. After a
 * `VERSION_CONFLICT` [onConflict] reloads the page, the input stays, and once it returned the next press sends the
 * version [member] then returns; if it threw, nothing is sent.
 */
class AddPackageModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    private val member: () -> Member,
    initialKind: String,
    val trainers: List<Provider>,
    private val onConflict: suspend () -> Unit,
    private val today: LocalDate = JerusalemTime.today(),
    private val newKey: () -> String = ::newIdempotencyKey,
) {
    private val _state = MutableStateFlow(AddPackageState(kind = initialKind, expiry = PackageRules.defaultExpiry(today)))
    val state: StateFlow<AddPackageState> = _state.asStateFlow()

    private val write = ConfirmedWrite<PackageWrite>(
        scope,
        send = { w, key -> api.createPackage(acting.branchId, acting.role, w.memberId, w.request, Mutation(key)) },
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

    /** The kind the window was opened from; couples can only be chosen when it opened from personal. */
    private val openedFrom = initialKind

    /** Whether the personal and couples chips show: from personal, with a partner, for a consultant or manager. */
    val canCouples: Boolean
        get() = openedFrom == "personal" && member().partner != null &&
            (acting.role == ActingRole.consultant || acting.role == ActingRole.manager)

    /** A personal package for a member with no trainer needs one picked. */
    val needsTrainer: Boolean get() = _state.value.kind == "personal" && member().assigned_trainer == null

    private fun edit(change: (AddPackageState) -> AddPackageState) {
        _state.update(change)
        write.inputsChanged()
    }

    fun setKind(kind: String) = edit { it.copy(kind = kind, trainerError = false) }

    fun setCount(text: String) = edit { it.copy(count = text.filter(Char::isDigit).take(COUNT_CHARS), countError = false) }

    fun setPrice(text: String) = edit { it.copy(price = text.take(PRICE_CHARS), priceError = false) }

    fun stepExpiry(weeks: Long, months: Long) = edit { it.copy(expiry = PackageRules.step(it.expiry, weeks, months, min = today)) }

    fun setNoExpiry(on: Boolean) = edit { it.copy(noExpiry = on) }

    fun pickTrainer(staffId: String) = edit { it.copy(trainerId = staffId, trainerError = false) }

    /** Shows [ref] (an errorRef) in the window, for a failure that happened while it was being opened. */
    fun showError(ref: String) = _state.update { it.copy(error = ref) }

    /**
     * Checks the input and adds the package. True once it is added. A second press while the first is out does nothing.
     * On success every member it touched is announced (both partners for a couples package) and the success note shows.
     */
    suspend fun confirm(): Boolean = prepare()?.let { write.run(it) } == WriteOutcome.Success

    private fun showBusy(busy: Boolean) = _state.update {
        if (busy) it.copy(busy = true, error = null, countError = false, priceError = false, trainerError = false) else it.copy(busy = false)
    }

    /** The write to send, or null when one is out or a field is missing (which then shows its red line). */
    private fun prepare(): PackageWrite? {
        if (!write.ready) return null
        val s = _state.value
        val countText = s.count.trim()
        val n = if (Regex("""^\d{1,4}$""").matches(countText)) countText.toInt() else 0
        val countBad = n < 1 || n > PackageRules.MAX_COUNT
        val minor = if (s.price.isBlank()) null else PackageRules.priceToMinor(s.price)
        val priceBad = s.price.isNotBlank() && minor == null
        val trainerBad = needsTrainer && s.trainerId == null
        if (countBad || priceBad || trainerBad) {
            _state.update {
                it.copy(countError = countBad, priceError = priceBad, trainerError = trainerBad, focusTick = it.focusTick + 1)
            }
            return null
        }
        val current = member()
        val body = CreatePackageBody(
            kind = PackageKindInput.valueOf(s.kind),
            count = n,
            expires_on = if (s.noExpiry) null else s.expiry.toString(),
            price_per_workout_minor = minor?.toInt(),
            first_trainer_staff_id = if (needsTrainer) s.trainerId else null,
            expected_member_version = current.version,
        )
        return PackageWrite(current.id, if (s.kind == "couples") current.partner?.member_id else null, body)
    }

    private suspend fun outcome(w: PackageWrite, outcome: WriteOutcome) {
        when (outcome) {
            WriteOutcome.Success -> {
                if (w.partnerId != null) MemberChanges.changed(w.memberId, w.partnerId) else MemberChanges.changed(w.memberId)
                Feedback.show(K.FEEDBACK_PACKAGE_ADDED)
            }
            is WriteOutcome.Failed -> _state.update { it.copy(error = errorRef(outcome.error)) }
            is WriteOutcome.Conflict -> {
                _state.update { it.copy(error = errorRef(outcome.error)) }
                write.reloadAfterConflict(onConflict)
            }
        }
    }
}
