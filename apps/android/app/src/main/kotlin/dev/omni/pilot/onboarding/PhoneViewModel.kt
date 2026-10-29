package dev.omni.pilot.onboarding

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.checkAdmission
import dev.omni.pilot.api.model.AdmissionCheckBody
import dev.omni.pilot.api.model.AdmissionResult
import dev.omni.pilot.api.model.DeskRequestBody
import dev.omni.pilot.api.model.PhoneChallengeBody
import dev.omni.pilot.api.model.PhoneVerifyBody
import dev.omni.pilot.api.model.SessionTokens
import dev.omni.pilot.api.openDeskRequest
import dev.omni.pilot.api.startPhoneChallenge
import dev.omni.pilot.api.verifyPhoneChallenge
import dev.omni.pilot.auth.AuthRepository
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.strings.K
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * Asks the server whether the account's verified phone is registered at the pilot branch. Whatever happens, `me` is
 * read again afterwards ([refreshMe], the gate's), so the gate re-reads the branch entry. The last answer is kept
 * because only an admission answer carries the branch's WhatsApp link, which the pending screen offers.
 */
class AdmissionChecker(
    private val api: ApiClient,
    private val calls: IdempotentCall,
    private val pilotBranchId: String,
    private val refreshMe: suspend () -> Unit,
) {
    private val _last = MutableStateFlow<AdmissionResult?>(null)
    val last: StateFlow<AdmissionResult?> = _last.asStateFlow()

    suspend fun check(): Result<AdmissionResult> {
        val result = try {
            val answer = calls.run("admission:$pilotBranchId") { key ->
                api.checkAdmission(AdmissionCheckBody(pilotBranchId), Mutation(key))
            }
            _last.value = answer
            Result.success(answer)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Result.failure(e)
        }
        refreshMe()
        return result
    }

    suspend fun reloadMe() = refreshMe()
}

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
) {
    /** D201: reception verifies a person whose code never came, but only once the resend wait is over. */
    val deskOffered: Boolean get() = step == PhoneStep.Code && countdownSeconds == 0
}

/** What a successful verification left to do: adopt its session, then ask for admission. */
private class Verified(var session: SessionTokens?, var adopted: Boolean)

/** S-02. The person enters a phone number, receives a six-digit WhatsApp code and verifies it. */
class PhoneViewModel(
    private val api: ApiClient,
    private val auth: AuthRepository,
    private val calls: IdempotentCall,
    private val clock: () -> Long,
    private val pilotBranchId: String,
    private val checker: AdmissionChecker,
    scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(PhoneState())
    val state: StateFlow<PhoneState> = _state.asStateFlow()

    private val countdown = Countdown(scope, clock) { s -> _state.update { it.copy(countdownSeconds = s) } }
    private val inFlight = AtomicBoolean(false)

    // A verification that succeeded must not be asked for again when only a later step failed.
    private var verified: Verified? = null

    private suspend fun single(block: suspend () -> Unit) {
        if (!inFlight.compareAndSet(false, true)) return
        _state.update { it.copy(busy = true) }
        try {
            block()
        } finally {
            _state.update { it.copy(busy = false) }
            inFlight.set(false)
        }
    }

    /** Sends a code to [raw] (what the person typed). Ignored while a request runs or the resend wait is on. */
    suspend fun send(raw: String) = single {
        if (countdown.running) return@single
        _state.update { it.copy(error = null, phoneError = null) }
        val e164 = normalizePhone(raw)
        if (e164 == null) {
            _state.update { it.copy(phoneError = "PHONE_INVALID") }
            return@single
        }
        try {
            val issued = calls.run("start:$e164") { key -> api.startPhoneChallenge(PhoneChallengeBody(e164), Mutation(key)) }
            verified = null
            _state.update { it.copy(step = PhoneStep.Code, phone = e164, challengeId = issued.challenge_id) }
            countdown.start(secondsUntil(issued.resend_after, clock()))
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            when {
                e is ApiProblem && e.code == "RATE_LIMITED" -> countdown.start(retryAfter(e))
                e is ApiProblem && e.code == "PHONE_INVALID" -> _state.update { it.copy(phoneError = "PHONE_INVALID") }
                else -> _state.update { it.copy(error = errorRef(e)) }
            }
        }
    }

    /** Sends a new code to the same number. */
    suspend fun resend() = send(_state.value.phone)

    suspend fun verify(code: String) = single {
        _state.update { it.copy(error = null) }
        val id = _state.value.challengeId ?: return@single
        try {
            if (verified == null) {
                val answer = calls.run("verify:$id:$code") { key -> api.verifyPhoneChallenge(id, PhoneVerifyBody(code), Mutation(key)) }
                verified = Verified(answer.session, adopted = false)
            }
            val v = verified!!
            if (!v.adopted) {
                auth.adoptVerified(v.session)
                v.session = null
                v.adopted = true
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // The server ended the challenge: the outcome of the check is unknown, so only a new code can go on (D198).
            val ref = if (e is ApiProblem && e.code == "CODE_UNAVAILABLE") K.PHONE_CHECK_FAILED else errorRef(e)
            _state.update { it.copy(error = ref) }
            return@single
        }
        checker.check().onFailure { e ->
            if (e is ApiProblem && e.code == "RATE_LIMITED") countdown.start(retryAfter(e)) else _state.update { it.copy(error = errorRef(e)) }
        }
    }

    /** D201: no code arrived. A desk request lets reception verify the person; the gate then moves to the desk screen. */
    suspend fun deskInstead() = single {
        val s = _state.value
        if (!s.deskOffered) return@single
        _state.update { it.copy(error = null) }
        try {
            calls.run("desk:${s.phone}") { key -> api.openDeskRequest(DeskRequestBody(pilotBranchId, s.phone), Mutation(key)) }
            checker.reloadMe()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = errorRef(e)) }
        }
    }

    fun changeNumber() {
        verified = null
        countdown.stop()
        _state.update { it.copy(step = PhoneStep.Enter, challengeId = null, error = null, phoneError = null) }
    }
}
