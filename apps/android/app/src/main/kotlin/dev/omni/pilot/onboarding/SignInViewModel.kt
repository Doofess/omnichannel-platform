package dev.omni.pilot.onboarding

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.authConfiguration
import dev.omni.pilot.api.model.SignupMethod
import dev.omni.pilot.auth.AuthRepository
import dev.omni.pilot.auth.GoogleIdResult
import dev.omni.pilot.auth.SignUpOutcome
import dev.omni.pilot.strings.K
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

enum class SignInMode { SignIn, SignUp }

sealed interface SignInNotice {
    data object ResetSent : SignInNotice

    data class CheckEmail(val email: String) : SignInNotice
}

/** [error] is an [errorRef]; [googleOffered] needs both the server's list and a client id in this build. */
data class SignInState(
    val mode: SignInMode = SignInMode.SignIn,
    val notice: SignInNotice? = null,
    val error: String? = null,
    val busy: Boolean = false,
    val googleOffered: Boolean = false,
)

/** S-01. Email and password sign-in or sign-up, password reset and the Google button. */
class SignInViewModel(
    private val auth: AuthRepository,
    api: ApiClient,
    private val googleClientId: String,
    scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(SignInState())
    val state: StateFlow<SignInState> = _state.asStateFlow()

    /** True after a confirm link signed the user in; show the banner, then call [consumeConfirmed]. */
    val justConfirmed: StateFlow<Boolean> = auth.justConfirmed

    private val inFlight = AtomicBoolean(false)

    init {
        // A failure to read the configuration only hides the optional Google button.
        scope.launch {
            try {
                val config = api.authConfiguration()
                val offered = SignupMethod.GOOGLE in config.signup_methods && googleClientId.isNotEmpty()
                _state.update { it.copy(googleOffered = offered) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
            }
        }
    }

    private suspend fun single(block: suspend () -> Unit) {
        if (!inFlight.compareAndSet(false, true)) return
        _state.update { it.copy(busy = true, error = null, notice = null) }
        try {
            block()
        } finally {
            _state.update { it.copy(busy = false) }
            inFlight.set(false)
        }
    }

    fun toggleMode() {
        _state.update {
            it.copy(mode = if (it.mode == SignInMode.SignIn) SignInMode.SignUp else SignInMode.SignIn, error = null, notice = null)
        }
    }

    fun consumeConfirmed() = auth.consumeConfirmed()

    suspend fun submit(email: String, password: String) = single {
        val address = email.trim()
        if (_state.value.mode == SignInMode.SignIn) {
            auth.signIn(address, password).onFailure { e -> fail(signInErrorRef(e)) }
        } else {
            auth.signUp(address, password)
                .onSuccess { outcome ->
                    // Signed in straight away: the session change moves the gate on. Otherwise a mail is on its way.
                    if (outcome == SignUpOutcome.ConfirmEmail) _state.update { it.copy(notice = SignInNotice.CheckEmail(address)) }
                }
                .onFailure { e -> fail(signInErrorRef(e)) }
        }
    }

    suspend fun forgotPassword(email: String) = single {
        val address = email.trim()
        if (address.isEmpty()) {
            fail(K.SIGN_IN_ENTER_EMAIL)
            return@single
        }
        auth.resetPassword(address)
            // The answer is the same whether or not the address is registered; only a missing connection is told.
            .onSuccess { _state.update { it.copy(notice = SignInNotice.ResetSent) } }
            .onFailure { e ->
                if (authFailureOf(e) == AuthFailure.Network) fail(K.COMMON_NETWORK_ERROR)
                else _state.update { it.copy(notice = SignInNotice.ResetSent) }
            }
    }

    /** [token] runs the Credential Manager sheet; the id token it returns is exchanged with Supabase. */
    suspend fun signInWithGoogle(token: suspend () -> GoogleIdResult) = single {
        val result = try {
            token()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            fail(errorRef(e))
            return@single
        }
        when (result) {
            GoogleIdResult.Cancelled -> Unit
            is GoogleIdResult.Token -> auth.signInWithGoogle(result.idToken, result.rawNonce).onFailure { e -> fail(signInErrorRef(e)) }
        }
    }

    private fun fail(ref: String) = _state.update { it.copy(error = ref) }
}
