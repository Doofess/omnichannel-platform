package dev.omni.pilot.members

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.member
import dev.omni.pilot.api.members
import dev.omni.pilot.api.model.ActivityBody
import dev.omni.pilot.api.model.Gender
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.RegisterMemberBody
import dev.omni.pilot.api.toMember
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.registerMember
import dev.omni.pilot.api.setMemberActivity
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.onboarding.normalizePhone
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.ui.ConfirmedWrite
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.NamePart
import dev.omni.pilot.ui.NamePartsDraft
import dev.omni.pilot.ui.NamesNeed
import dev.omni.pilot.ui.PersonDetails
import dev.omni.pilot.ui.birthDateToIso
import dev.omni.pilot.ui.checkNameParts
import dev.omni.pilot.ui.joinName
import dev.omni.pilot.ui.shownName
import java.time.Instant
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * What the register window holds. [clientNumberError] is the errorRef code shown under the client-number field (a local
 * check or the server's). [gender], [birthDate] (typed `DD/MM/YYYY`) and [email] are the optional "more details", with [birthError]
 * and [emailError] their `details.*Invalid` keys. [confirming] is the second step. [error] is an errorRef shown as a banner. [registered] is the
 * member once the register write was answered: from then on register is never sent again. [activationFailed] says the
 * registration is saved but the follow-up activation was not done. [existing] is the duplicate-phone state (the window
 * offers the member already registered), [existingNotFound] says that member could not be listed. [restored] says the register
 * answer was the hidden earlier card of a number that came back from the staff pool (D500), not a new one. [focusTick] grows each
 * time a press found something wrong: a Continue with an error, any refused registration (one that returns to the form, or another
 * failure that stays on the confirmation with its banner), or a failed activation (after the registration, or on its retry), so the window brings the first field in error, Open existing or the banner
 * into view (constraint 18, issue #213); typing, opening and [RegisterMemberModel.back] leave it.
 */
data class RegisterMemberState(
    val names: NamePartsDraft = NamePartsDraft(),
    val nameErrors: Map<NamePart, String> = emptyMap(),
    val phone: String = "",
    val clientNumber: String = "",
    val gender: String? = null,
    val birthDate: String = "",
    val email: String = "",
    val birthError: String? = null,
    val emailError: String? = null,
    val activateNow: Boolean = false,
    val phoneError: Boolean = false,
    val clientNumberError: String? = null,
    val confirming: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val registered: Member? = null,
    val activationFailed: Boolean = false,
    val existing: Boolean = false,
    val existingNotFound: Boolean = false,
    val restored: Boolean = false,
    val focusTick: Int = 0,
) {
    /** The name the confirmation shows: the viewer's language, the other one when that is empty. */
    fun shownName(lang: Lang): String = shownName(joinName(names.firstHe, names.lastHe), joinName(names.firstEn, names.lastEn), lang)
}

private const val CLIENT_NUMBER_INVALID = "CLIENT_NUMBER_INVALID"
private const val BAD_BIRTH = "bad"
private val CLIENT_NUMBER = Regex("^[0-9]{4,5}$")

/**
 * The register window (plan 38, D094, D286, D345, D466; port of the desktop `RegisterMemberDialog`): a form (phone and client number
 * required; names, gender, birth date and email optional, a typed name still passes its letter rule), a confirmation
 * ([next], [confirm]), then up to two writes and a read.
 *
 * - Register and activate are two intents, each a [ConfirmedWrite]. Once register was answered the window keeps the answered
 *   [Member] and never sends register again. A lost answer of either write goes again with the same body and key.
 * - Activation ([mayActivate] and [RegisterMemberState.activateNow]) sends the answered version with the fixed reason. A
 *   `VERSION_CONFLICT` reads the member again and the retry ([retryActivation]) sends its new version under a new key. Any
 *   failure leaves [RegisterMemberState.activationFailed]: the registration is saved and [openRegistered] opens it.
 * - When the writes are done the model reads the member: on success [open] holds it (the page to open), on failure
 *   [closed] turns true (a trainer cannot read a member they do not train): the window closes with the feedback.
 * - One press at a time: a press while a write or that read is out does nothing, and a finished window sends nothing more.
 *
 * `PHONE_INVALID`, `CLIENT_NUMBER_INVALID` and `CLIENT_NUMBER_TAKEN` go back to the form and mark the field. `PHONE_IS_STAFF`
 * (D473) goes back with that error's text.
 * `PHONE_ALREADY_REGISTERED` goes back with the error and [openExisting].
 */
class RegisterMemberModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val scope: CoroutineScope,
    val mayActivate: Boolean,
    private val activationReason: () -> String,
    newKey: () -> String = ::newIdempotencyKey,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private val _state = MutableStateFlow(RegisterMemberState())
    val state: StateFlow<RegisterMemberState> = _state.asStateFlow()

    private val _open = MutableStateFlow<Member?>(null)

    /** The member whose page should open (just registered, or the one already registered under that phone). */
    val open: StateFlow<Member?> = _open.asStateFlow()

    private val _closed = MutableStateFlow(false)

    /** True when the registration is done but the new member cannot be read: the window closes and opens no page. */
    val closed: StateFlow<Boolean> = _closed.asStateFlow()

    private val working = AtomicBoolean(false)
    private val finished = AtomicBoolean(false)
    private val looking = AtomicBoolean(false)

    // Each edit makes an [openExisting] lookup that is still out stale: its answer opens nothing.
    private val lookupGen = AtomicInteger(0)

    private val registerWrite = ConfirmedWrite<RegisterMemberBody>(
        scope,
        prepare = ::prepareRegister,
        send = { body, key ->
            val answered = api.registerMember(acting.branchId, acting.role, body, Mutation(key))
            _state.update { it.copy(registered = answered.toMember(), restored = answered.restored) }
        },
        onError = ::registerFailed,
        newKey = newKey,
        allowHeld = { _state.value.confirming },
    )

    private val activateWrite = ConfirmedWrite<ActivityBody>(
        scope,
        prepare = { _state.value.registered?.let { ActivityBody(active = true, expected_version = it.version, reason = activationReason()) } },
        send = { body, key ->
            val id = _state.value.registered?.id ?: throw IllegalStateException("not registered")
            val answered = api.setMemberActivity(acting.branchId, acting.role, id, body, Mutation(key))
            _state.update { it.copy(registered = answered) }
        },
        // The retry's failure comes through here too, so every refused activation grows the tick.
        onError = { e -> _state.update { it.copy(activationFailed = true, error = errorRef(e), focusTick = it.focusTick + 1) } },
        reload = {
            val id = _state.value.registered?.id
            if (id == null) {
                false
            } else {
                val fresh = api.member(acting.branchId, acting.role, id)
                _state.update { it.copy(registered = fresh) }
                true
            }
        },
        newKey = newKey,
    )

    private fun willActivate(): Boolean = mayActivate && _state.value.activateNow

    private fun edit(change: (RegisterMemberState) -> RegisterMemberState) {
        if (_state.value.registered != null || finished.get()) return
        lookupGen.incrementAndGet()
        _state.update(change)
        registerWrite.inputsChanged()
    }

    /** Types into one name part (cut to 50); the error under that part goes away. */
    fun setName(part: NamePart, text: String) = edit { it.copy(names = it.names.typed(part, text), nameErrors = it.nameErrors - part) }

    fun setPhone(text: String) = edit { it.copy(phone = text, phoneError = false, existing = false, existingNotFound = false, error = null) }

    /** Digits only, at most five. */
    fun setClientNumber(text: String) =
        edit { it.copy(clientNumber = text.filter { c -> c in '0'..'9' }.take(5), clientNumberError = null, existing = false, existingNotFound = false, error = null) }

    /** Picks the gender; picking the chosen one again clears it (nothing chosen sends no field). */
    fun setGender(value: String) {
        if (value !in PersonDetails.GENDERS) return
        edit { it.copy(gender = if (it.gender == value) null else value) }
    }

    fun setBirthDate(typed: String) = edit { it.copy(birthDate = typed, birthError = null) }

    fun setEmail(text: String) = edit { it.copy(email = text.take(PersonDetails.EMAIL_MAX), emailError = null) }

    private fun today(): String = Instant.ofEpochMilli(clock()).atZone(JerusalemTime.ZONE).toLocalDate().toString()

    /** The birth date as ISO: null when blank, [BAD_BIRTH] when it is typed but not a real date up to today. */
    private fun birthIso(typed: String): String? {
        val t = typed.trim()
        if (t.isEmpty()) return null
        val iso = birthDateToIso(t) ?: return BAD_BIRTH
        return if (PersonDetails.isBirthDate(iso, today())) iso else BAD_BIRTH
    }

    /** Ignored unless the acting role may activate (`members.activity`). */
    fun setActivateNow(on: Boolean) {
        if (!mayActivate || _state.value.registered != null || finished.get()) return
        _state.update { it.copy(activateNow = on) }
    }

    /** The form's press: checks the input and, when it is complete, opens the confirmation. Sends nothing. */
    fun next() {
        val s = _state.value
        if (s.registered != null || s.busy || finished.get()) return
        val names = checkNameParts(s.names, need = NamesNeed.None)
        val badPhone = normalizePhone(s.phone.trim()) == null
        val badClient = !CLIENT_NUMBER.matches(s.clientNumber)
        val badBirth = birthIso(s.birthDate) == BAD_BIRTH
        val badEmail = s.email.isNotBlank() && !PersonDetails.isEmail(s.email)
        val ok = names.ok && !badPhone && !badClient && !badBirth && !badEmail
        _state.update {
            it.copy(
                nameErrors = NamePart.entries.mapNotNull { p -> names.errorKey(p)?.let { k -> p to k } }.toMap(), phoneError = badPhone, clientNumberError = if (badClient) CLIENT_NUMBER_INVALID else null,
                birthError = if (badBirth) K.DETAILS_BIRTH_DATE_INVALID else null, emailError = if (badEmail) K.DETAILS_EMAIL_INVALID else null,
                existing = false, existingNotFound = false, error = null,
                confirming = ok, focusTick = if (ok) it.focusTick else it.focusTick + 1,
            )
        }
    }

    /** Leaves the confirmation for the form; the input stays. */
    fun back() {
        val s = _state.value
        if (s.registered != null || s.busy || finished.get()) return
        _state.update { it.copy(confirming = false, error = null) }
    }

    /** The confirmation's press: register (once), then activate if asked, then read the member. A press while one runs does nothing. */
    fun confirm() {
        val s = _state.value
        if (!s.confirming && s.registered == null) return
        start()
    }

    /** After a failed activation: sends activation again (register is not sent), then reads the member. */
    fun retryActivation() {
        val s = _state.value
        if (s.registered == null || !s.activationFailed) return
        start()
    }

    /** After a failed activation: the registered member's page. */
    fun openRegistered() {
        _state.value.registered?.let { _open.value = it }
    }

    /** Duplicate phone: lists this branch's members with the normalised phone and opens the first hit, or says there is none. */
    suspend fun openExisting() {
        val phone = normalizePhone(_state.value.phone.trim()) ?: return
        if (!looking.compareAndSet(false, true)) return
        try {
            _state.update { it.copy(existingNotFound = false) }
            val gen = lookupGen.get()
            val hit = try {
                api.members(acting.branchId, acting.role, null, null, null, phoneE164 = phone).data.firstOrNull()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            if (gen != lookupGen.get()) return
            if (hit != null) _open.value = hit else _state.update { it.copy(existingNotFound = true) }
        } finally {
            looking.set(false)
        }
    }

    private fun start() {
        if (finished.get() || !working.compareAndSet(false, true)) return
        if (finished.get()) {
            working.set(false)
            return
        }
        _state.update { it.copy(busy = true, error = null) }
        scope.launch {
            try {
                proceed()
            } finally {
                _state.update { it.copy(busy = false) }
                working.set(false)
            }
        }
    }

    private suspend fun proceed() {
        if (_state.value.registered == null) {
            if (!registerWrite.confirm()) return
            _state.value.registered?.let { MemberChanges.changed(it.id) }
        }
        val activate = willActivate()
        if (activate) {
            if (!activateWrite.confirm()) return
            _state.update { it.copy(activationFailed = false, error = null) }
        }
        val id = _state.value.registered?.id ?: return
        finished.set(true)
        MemberChanges.changed(id)
        val fresh = try {
            api.member(acting.branchId, acting.role, id)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }
        // The note shows as the window closes, so a slow read cannot use up its time behind the window.
        // A returned card stays inactive until a manager turns it on (D500): the note says so, unless it was just activated.
        Feedback.show(
            when {
                activate -> K.FEEDBACK_MEMBER_REGISTERED_ACTIVE
                _state.value.restored -> K.MEMBERS_RESTORED
                else -> K.FEEDBACK_MEMBER_REGISTERED
            },
        )
        if (fresh != null) _open.value = fresh else _closed.value = true
    }

    private fun prepareRegister(): RegisterMemberBody? {
        val s = _state.value
        if (!s.confirming) return null
        val phone = normalizePhone(s.phone.trim()) ?: return null
        val names = checkNameParts(s.names, need = NamesNeed.None)
        if (!names.ok || !CLIENT_NUMBER.matches(s.clientNumber)) return null
        val birth = birthIso(s.birthDate)
        if (birth == BAD_BIRTH) return null
        val email = s.email.trim().ifEmpty { null }
        if (email != null && !PersonDetails.isEmail(email)) return null
        return RegisterMemberBody(
            phone_e164 = phone, client_number = s.clientNumber,
            first_name_he = names.he.first, last_name_he = names.he.last, first_name_en = names.en.first, last_name_en = names.en.last,
            gender = s.gender?.let { w -> Gender.entries.first { it.name == w } }, birth_date = birth, email = email,
        )
    }

    private suspend fun registerFailed(e: Exception) {
        val code = (e as? ApiProblem)?.code
        _state.update {
            val back = when (code) {
                "PHONE_INVALID" -> it.copy(confirming = false, phoneError = true)
                CLIENT_NUMBER_INVALID, "CLIENT_NUMBER_TAKEN" -> it.copy(confirming = false, clientNumberError = code)
                "PHONE_ALREADY_REGISTERED" -> it.copy(confirming = false, existing = true, error = code)
                "PHONE_IS_STAFF" -> it.copy(confirming = false, error = code)
                else -> it.copy(error = errorRef(e))
            }
            back.copy(focusTick = it.focusTick + 1)
        }
    }
}
