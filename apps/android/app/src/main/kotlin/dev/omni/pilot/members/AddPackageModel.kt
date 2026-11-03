package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.createPackage
import dev.omni.pilot.api.member
import dev.omni.pilot.api.priceList
import dev.omni.pilot.api.model.CreatePackageBody
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.PriceEntry
import dev.omni.pilot.api.model.PackageKindInput
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.api.newIdempotencyKey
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
 * What the add-package window holds. [kind] is `personal`, `couples` or `counselling`; [count] and [price] are what was
 * typed. [error] is an errorRef. [partner] is the member picked to link with in a couples sale to an unlinked member
 * ([partnerError]: a press found none); [linkWindow] is true while the centred question naming both is open (D278, D316).
 * [focusTick] grows each time a press found something missing, so the window moves focus.
 */
data class AddPackageState(
    val kind: String,
    val count: String = "",
    val price: String = "",
    val expiry: LocalDate,
    val noExpiry: Boolean = false,
    val trainerId: String? = null,
    val prices: List<PriceEntry>? = null,
    val pricesLoading: Boolean = false,
    val priceId: String? = null,
    val priceChoiceError: Boolean = false,
    val countError: Boolean = false,
    val priceError: Boolean = false,
    val trainerError: Boolean = false,
    val partner: Member? = null,
    val partnerError: Boolean = false,
    val linkWindow: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val focusTick: Int = 0,
)

/** Personal and couples are sold from the price list; counselling is typed. */
private fun fromPriceList(kind: String) = kind == "personal" || kind == "couples"

/** The live entries of the chosen kind, once the list is loaded (null while it is not). */
val AddPackageState.kindPrices: List<PriceEntry>? get() = prices?.filter { it.kind.value == kind }

private const val COUNT_CHARS = 4
private const val PRICE_CHARS = 9

/** What one send holds: the member it is for, the partner a couples package also touches, and the request itself. */
private class PackageWrite(val memberId: String, val partnerId: String?, val request: CreatePackageBody)

/**
 * Entering a package (port of `AddPackageSheet.tsx`, D101, D244): a count of 1 to 200, an expiry (default one year, D161,
 * or none), an optional price per unit typed in shekels and sent as agorot. A member with a live partner can get a couples
 * package, which credits both partners. An unlinked member with a trainer can get one too, when the acting role has
 * `members.couples`: the sale names a partner of the same trainer, a centred window confirms the link (D278), and the server
 * links the pair and records the sale in one transaction (D316). A personal package for a member with no trainer needs the
 * first trainer. A press with something missing shows a red line under the field and sends nothing (D238).
 *
 * The window is one intent ([ConfirmedWrite]): its key is made when it opens and reused, with the same body, for every retry
 * after a dropped connection; another pick or typed value, or any answer from the server, makes a new one. After a
 * `VERSION_CONFLICT` [onConflict] reloads the page (true: fresh data arrived; a picked partner is read again too), the
 * input stays, and the next press sends the versions [member] and the partner then return; until a reload succeeded a press
 * only tries the reload again. A `MEMBER_ALREADY_LINKED` reloads the page as well.
 */
class AddPackageModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    private val member: () -> Member,
    initialKind: String,
    val trainers: List<Provider>,
    private val onConflict: suspend () -> Boolean,
    private val today: LocalDate = JerusalemTime.today(),
    newKey: () -> String = ::newIdempotencyKey,
) {
    private val _state = MutableStateFlow(AddPackageState(kind = initialKind, expiry = PackageRules.defaultExpiry(today)))
    val state: StateFlow<AddPackageState> = _state.asStateFlow()

    private val write = ConfirmedWrite(
        scope,
        prepare = ::prepare,
        send = { w, key -> api.createPackage(acting.branchId, acting.role, w.memberId, w.request, Mutation(key)) },
        onSuccess = { w ->
            if (w.partnerId != null) MemberChanges.changed(w.memberId, w.partnerId) else MemberChanges.changed(w.memberId)
            Feedback.show(K.FEEDBACK_PACKAGE_ADDED)
        },
        onError = { e ->
            _state.update { it.copy(error = errorRef(e)) }
            // Someone linked the member since the page was read: read it again, so a live partner is seen.
            if (e is ApiProblem && e.code == "MEMBER_ALREADY_LINKED") runCatching { onConflict() }
        },
        reload = { onConflict() && readPartner() },
        onBusy = { busy ->
            _state.update {
                if (busy) it.copy(busy = true, error = null, countError = false, priceError = false, trainerError = false, priceChoiceError = false) else it.copy(busy = false)
            }
        },
        newKey = newKey,
        // A held body that links a pair goes only from inside its window: closing the window and pressing Add opens it again.
        allowHeld = { w ->
            if (w.request.partner_member_id != null && !_state.value.linkWindow) {
                _state.update { it.copy(linkWindow = true) }
                false
            } else {
                true
            }
        },
    )

    /** True once the write is done; the window closes from it. */
    val done: StateFlow<Boolean> get() = write.done

    /** Checks the input and starts the write on the app scope, so it is announced even if the window has gone. */
    fun submit() = write.submit()

    /** The kind the window was opened from; couples can only be chosen when it opened from personal. */
    private val openedFrom = initialKind

    /**
     * Whether the personal and couples chips show: from personal, for a role with `members.couples`, when the member has a
     * live partner or a trainer to share with a new one.
     */
    val canCouples: Boolean
        get() = openedFrom == "personal" && acting.mayCouples && (member().partner != null || (member().assigned_trainer != null && member().bookable))

    /** A couples sale to an unlinked member names the partner to link. */
    val needsPartner: Boolean get() = _state.value.kind == "couples" && member().partner == null

    /** The trainer the partner must share; the picker is narrowed to their members. */
    val partnerTrainerId: String? get() = member().assigned_trainer?.staff_id

    /** The trainer-narrowed search behind the partner picker. */
    val partners = PartnerSearch(api, acting)

    /** A personal package for a member with no trainer needs one picked. */
    val needsTrainer: Boolean get() = _state.value.kind == "personal" && member().assigned_trainer == null

    private fun edit(change: (AddPackageState) -> AddPackageState) {
        _state.update(change)
        write.inputsChanged()
    }

    fun setKind(kind: String) = edit { it.copy(kind = kind, trainerError = false, priceId = null, priceChoiceError = false, partnerError = false) }

    /** Picks the member a couples sale links with. */
    fun pickPartner(m: Member) = edit { it.copy(partner = m, partnerError = false) }

    /** Closes the link window and sends nothing. */
    fun dismissLinkWindow() = _state.update { it.copy(linkWindow = false) }

    /** Reads the picked partner again for its version, after a conflict; true when there is none or it arrived. */
    private suspend fun readPartner(): Boolean {
        val picked = _state.value.partner ?: return true
        return try {
            val fresh = api.member(acting.branchId, acting.role, picked.id)
            _state.update { if (it.partner?.id == fresh.id) it.copy(partner = fresh) else it }
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            false
        }
    }

    fun pickPrice(priceId: String) = edit { it.copy(priceId = priceId, priceChoiceError = false) }

    /** Reads the live price entries once, for personal and couples; a failure shows in the window's banner. */
    suspend fun loadPrices() {
        if (_state.value.prices != null) return
        _state.update { it.copy(pricesLoading = true) }
        try {
            val list = api.priceList(acting.branchId, acting.role).prices
            _state.update { it.copy(prices = list, pricesLoading = false) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(pricesLoading = false, error = errorRef(e)) }
        }
    }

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
    suspend fun confirm(): Boolean = write.confirm()

    /** The write to send, or null when a field is missing (which then shows its red line). */
    private fun prepare(): PackageWrite? {
        val s = _state.value
        val countText = s.count.trim()
        val n = if (Regex("""^\d{1,4}$""").matches(countText)) countText.toInt() else 0
        val listed = fromPriceList(s.kind)
        val countBad = !listed && (n < 1 || n > PackageRules.MAX_COUNT)
        val minor = if (listed || s.price.isBlank()) null else PackageRules.priceToMinor(s.price)
        val priceBad = !listed && s.price.isNotBlank() && minor == null
        val trainerBad = needsTrainer && s.trainerId == null
        val choiceBad = listed && s.kindPrices?.any { it.price_id == s.priceId } != true
        val partner = if (needsPartner) s.partner else null
        val partnerBad = needsPartner && partner == null
        if (countBad || priceBad || trainerBad || choiceBad || partnerBad) {
            _state.update {
                it.copy(
                    countError = countBad, priceError = priceBad, trainerError = trainerBad, priceChoiceError = choiceBad,
                    partnerError = partnerBad, focusTick = it.focusTick + 1,
                )
            }
            return null
        }
        // A sale that links a pair asks first, in its own window (D278); only the press inside that window sends it.
        if (partner != null && !s.linkWindow) {
            _state.update { it.copy(linkWindow = true) }
            return null
        }
        val current = member()
        val body = CreatePackageBody(
            kind = PackageKindInput.valueOf(s.kind),
            price_id = if (listed) s.priceId else null,
            count = if (listed) null else n,
            expires_on = if (s.noExpiry) null else s.expiry.toString(),
            price_per_workout_minor = minor?.toInt(),
            first_trainer_staff_id = if (needsTrainer) s.trainerId else null,
            expected_member_version = current.version,
            partner_member_id = partner?.id,
            expected_partner_version = partner?.version,
        )
        return PackageWrite(current.id, if (s.kind == "couples") partner?.id ?: current.partner?.member_id else null, body)
    }
}
