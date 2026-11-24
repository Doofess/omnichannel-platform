package dev.omni.pilot.onboarding

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.answerMayBeLost
import dev.omni.pilot.api.checkAdmission
import dev.omni.pilot.api.model.AdmissionCheckBody
import dev.omni.pilot.api.model.AdmissionResult
import dev.omni.pilot.api.model.Client
import dev.omni.pilot.api.model.Locale
import dev.omni.pilot.api.model.SignInCodeBody
import dev.omni.pilot.api.model.SignInVerifyBody
import dev.omni.pilot.api.signInStartCode
import dev.omni.pilot.api.signInVerify
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.strings.K
import java.time.Instant
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * Asks the server whether the account's verified phone is registered at the pilot branch. [check] reads `me` again
 * afterwards ([refreshMe], the gate's), so the gate re-reads the branch entry; [checkQuietly] does not, for a sign-in
 * that holds the gate's routing.
 */
class AdmissionChecker(
    private val api: ApiClient,
    private val calls: IdempotentCall,
    private val pilotBranchId: String,
    private val refreshMe: suspend () -> Unit,
) {
    /** [checkQuietly], then the gate reads `me` again. */
    suspend fun check(): Result<AdmissionResult> {
        val result = checkQuietly()
        refreshMe()
        return result
    }

    /** The check without the `me` read: a sign-in runs it while the gate holds its routing ([SignInFinisher]). */
    suspend fun checkQuietly(): Result<AdmissionResult> =
        try {
            val answer = calls.run("admission:$pilotBranchId") { key ->
                api.checkAdmission(AdmissionCheckBody(pilotBranchId), Mutation(key))
            }
            Result.success(answer)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Result.failure(e)
        }
}

private const val DESK_SIGN_IN_REQUIRED = "DESK_SIGN_IN_REQUIRED"

/** The server's resend wait (`RESEND_AFTER_MS`); a longer refusal is a cap (hourly, failed checks), not "a code was just sent". */
private const val RESEND_WAIT_SECONDS = 60

enum class PhoneStep { Enter, Code }

/**
 * [error] and [phoneError] are stored as an [errorRef] (an API code or a catalog key), so the text follows the
 * language when shown. [phoneError] is the number-field message; [error] is everything else.
 */
data class PhoneState(
    val step: PhoneStep = PhoneStep.Enter,
    val phone: String = "",
    val challengeId: String? = null,
    val countdownSeconds: Int = 0,
    val error: String? = null,
    val phoneError: String? = null,
    val busy: Boolean = false,
    /** Codes sent to [phone] on this sign-in attempt (D461). */
    val sends: Int = 0,
    /** D497: the server refused a send to the number a code already went to; the screen explains the wait ([countdownSeconds]). */
    val alreadySent: Boolean = false,
    /** D498: "I got the code" is offered on the number step while the earlier code of [phone] is valid. */
    val gotCodeOffered: Boolean = false,
) {
    /** D461: "send again" until a second code went to this number. */
    val resendOffered: Boolean get() = step == PhoneStep.Code && sends < 2

    /** D201, D461 (revises D388): reception verifies a person whose codes never came, only once the second code's wait is over, or at once after a refused "send again" (D474). */
    val deskOffered: Boolean get() = step == PhoneStep.Code && sends >= 2 && countdownSeconds == 0
}

/**
 * S-02. The person enters a phone number, receives a six-digit WhatsApp code and verifies it. Send, verify and the desk
 * request run in [scope] (the app's) and the caller waits for them: a rotation that disposes the screen cancels the
 * caller, not a call the server acts on once (a code sent, a session minted), so its answer lands in this model, which
 * outlives the screen (review I2).
 */
class PhoneViewModel(
    private val api: ApiClient,
    private val calls: IdempotentCall,
    private val clock: () -> Long,
    private val installationId: suspend () -> String,
    private val finisher: SignInFinisher,
    val desk: DeskSignInModel,
    private val scope: CoroutineScope,
    /** The branch this code is asked for from the chooser (a signed-out row); the sign-in opens it when usable. */
    private val target: String? = null,
) {
    private val _state = MutableStateFlow(PhoneState())
    val state: StateFlow<PhoneState> = _state.asStateFlow()

    // Whether the person picked the number field over the remembered card (L19, D455); null until they pick. It lives here,
    // not in the screen, so opening the public branch page and coming back leaves the view they came from (back returns to it).
    private val _numberChosen = MutableStateFlow<Boolean?>(null)
    val numberChosen: StateFlow<Boolean?> = _numberChosen.asStateFlow()

    fun chooseNumber(chosen: Boolean) {
        _numberChosen.value = chosen
    }

    private val countdown = Countdown(scope, clock) { s -> _state.update { it.copy(countdownSeconds = s, alreadySent = it.alreadySent && s > 0) } }
    private val inFlight = AtomicBoolean(false)

    // A verify answer that may have been lost (or a sign-in that failed after the server spent the code) makes the
    // next "wrong code" or "expired" answer for this challenge unreliable: it reads as "request a new one".
    private var answerLost = false

    /** D498: the last code the server issued, kept so "I got the code" can return to it while it is valid. */
    private class EarlierCode(val challengeId: String, val phone: String, val expiresAt: String, val resendAfter: String) {
        /** Any verify call on the challenge, whatever the answer: the code was entered, so it is not one that arrived late. */
        @Volatile var tried = false
    }

    private var earlier: EarlierCode? = null
    private var expiryJob: Job? = null

    private fun expiryMs(c: EarlierCode): Long? = try {
        Instant.parse(c.expiresAt).toEpochMilli()
    } catch (_: Exception) {
        null
    }

    /** Shows "I got the code" for the earlier code of [phone] until it expires (checked by the clock each second, as [Countdown] does). */
    private fun offerEarlierCode(phone: String) {
        val code = earlier?.takeIf { it.phone == phone && !it.tried } ?: return
        val until = expiryMs(code) ?: return
        if (clock() >= until) return
        _state.update { it.copy(gotCodeOffered = true) }
        expiryJob?.cancel()
        expiryJob = scope.launch {
            while (clock() < until) delay(1000)
            _state.update { it.copy(gotCodeOffered = false) }
        }
    }

    /** D498: back to the code step with the earlier challenge, its resend wait continuing; the send count is unchanged. */
    fun resumeEarlierCode() {
        if (!_state.value.gotCodeOffered) return
        val code = earlier ?: return
        expiryJob?.cancel()
        answerLost = false
        _state.update {
            it.copy(step = PhoneStep.Code, phone = code.phone, challengeId = code.challengeId, gotCodeOffered = false, alreadySent = false, error = null, phoneError = null)
        }
        countdown.start(secondsUntil(code.resendAfter, clock(), 0))
    }

    /** One operation at a time, run in the app scope; the caller waits for it, but cancelling the caller does not stop it. */
    private suspend fun single(block: suspend () -> Unit) = scope.async {
        if (!inFlight.compareAndSet(false, true)) return@async
        _state.update { it.copy(busy = true) }
        try {
            block()
        } finally {
            _state.update { it.copy(busy = false) }
            inFlight.set(false)
        }
    }.await()

    /** Sends a code to [raw] (what the person typed), in the language [locale] the screen shows. Ignored while a request runs or the resend wait is on. */
    suspend fun send(raw: String, locale: Locale) = single {
        if (countdown.running) {
            // Review C: the "already sent" wait is for one number; a different number is not held by it.
            // A number that does not parse falls through to the usual validation below (its error, no request).
            val typed = normalizePhone(raw)
            if (!_state.value.alreadySent || typed == _state.value.phone) return@single
            if (typed != null) {
                expiryJob?.cancel()
                countdown.stop()
                _state.update { it.copy(alreadySent = false, gotCodeOffered = false) }
            }
        }
        desk.consumeError()
        _state.update { it.copy(error = null, phoneError = null) }
        val e164 = normalizePhone(raw)
        if (e164 == null) {
            _state.update { it.copy(phoneError = "PHONE_INVALID") }
            return@single
        }
        try {
            val body = SignInCodeBody(phone_e164 = e164, install_id = installationId(), locale = locale, client = Client.android)
            val issued = calls.run("start:$e164") { key -> api.signInStartCode(body, Mutation(key)) }
            answerLost = false
            _state.update { it.copy(step = PhoneStep.Code, phone = e164, challengeId = issued.challenge_id, alreadySent = false, sends = if (it.phone == e164) it.sends + 1 else 1) }
            earlier = EarlierCode(issued.challenge_id, e164, issued.expires_at, issued.resend_after)
            expiryJob?.cancel()
            _state.update { it.copy(gotCodeOffered = false) }
            countdown.start(secondsUntil(issued.resend_after, clock()))
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            when {
                // D474: a "send again" refused for too many attempts counts as the second try,
                // and reception is offered at once, because no code can come during the server's wait. A refused first send
                // (the number screen) still waits.
                e is ApiProblem && e.code == "RATE_LIMITED" && _state.value.step == PhoneStep.Code && _state.value.phone == e164 ->
                    _state.update { it.copy(sends = maxOf(it.sends + 1, 2)) }
                // D497: on the number step, a number a code already went to says so while the wait runs.
                e is ApiProblem && e.code == "RATE_LIMITED" -> {
                    // Review A: only the resend wait (60 s) is "already sent"; the hourly and failed-check caps wait far longer.
                    if (_state.value.phone == e164 && _state.value.sends >= 1 && e.retryAfterSeconds?.let { it in 1..RESEND_WAIT_SECONDS } == true) {
                        _state.update { it.copy(alreadySent = true) }
                        offerEarlierCode(e164)
                    }
                    countdown.start(retryAfter(e))
                }
                e is ApiProblem && e.code == "PHONE_INVALID" -> _state.update { it.copy(phoneError = "PHONE_INVALID") }
                else -> _state.update { it.copy(error = errorRef(e)) }
            }
        }
    }

    /** Sends a new code to the same number, once (D461): ignored after the second code. */
    suspend fun resend(locale: Locale) {
        if (!_state.value.resendOffered) return
        send(_state.value.phone, locale)
    }

    /**
     * Checks [code]. One shot: a good code signs in through [SignInFinisher]; both run in the app scope, so leaving the
     * screen (a rotation) in the middle of either does not stop the sign-in.
     */
    suspend fun verify(code: String) = single {
        desk.consumeError()
        _state.update { it.copy(error = null) }
        val id = _state.value.challengeId ?: return@single
        earlier?.takeIf { it.challengeId == id }?.tried = true
        val completed = try {
            api.signInVerify(id, SignInVerifyBody(code = code, install_id = installationId()))
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (e is ApiProblem && e.code == DESK_SIGN_IN_REQUIRED) {
                openDesk(_state.value.phone, DESK_SIGN_IN_REQUIRED)
                return@single
            }
            val lostBefore = answerLost
            // The server spends the challenge for both refusals (`REFUSALS` in the sign-in route), so a later "wrong code" is unreliable.
            if (answerMayBeLost(e) || (e is ApiProblem && (e.code == "ACCOUNT_DISABLED" || e.code == "RECOVERY_IN_PROGRESS"))) answerLost = true
            val ref = when {
                // The server ended the challenge: the outcome of the check is unknown, so only a new code can go on (D198).
                e is ApiProblem && e.code == "CODE_UNAVAILABLE" -> K.PHONE_CHECK_FAILED
                // After a lost answer the code may already have been spent: "wrong code" would mislead.
                e is ApiProblem && lostBefore && (e.code == "CHALLENGE_INVALID" || e.code == "CHALLENGE_EXPIRED") -> K.PHONE_CHECK_FAILED
                else -> errorRef(e)
            }
            _state.update { it.copy(error = ref) }
            return@single
        }
        try {
            finisher.finish(completed.session, target)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // The code is spent, so a second try with it would only say it is wrong.
            answerLost = true
            _state.update { it.copy(error = errorRef(e)) }
        }
    }

    /** D201: asks reception to verify the number the code was sent to. Only offered once the second code's wait is over, or after a refused "send again" (D461, D474, [PhoneState.deskOffered]). */
    suspend fun deskInstead() = single {
        if (!_state.value.deskOffered) return@single
        desk.consumeError()
        openDesk(_state.value.phone, reason = null)
    }

    /** Opens the desk sign-in; a failure shows on this screen, because the desk screen is not up yet. */
    private suspend fun openDesk(phone: String, reason: String?) {
        if (!desk.open(phone, reason)) {
            _state.update { it.copy(error = desk.state.value.error) }
            // The screen shows this error once: the phone's copy stays, the desk's is dropped.
            desk.consumeError()
        }
    }

    fun changeNumber() {
        answerLost = false
        countdown.stop()
        _state.update { it.copy(step = PhoneStep.Enter, challengeId = null, error = null, phoneError = null, alreadySent = false) }
    }
}
