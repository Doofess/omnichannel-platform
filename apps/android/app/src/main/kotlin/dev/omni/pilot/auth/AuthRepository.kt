package dev.omni.pilot.auth

import android.net.Uri
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.model.SessionTokens
import dev.omni.pilot.api.model.SignoutBody
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.signOut
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** Sign-in state and the sign-in, sign-up, recovery and sign-out actions over an [AuthGateway]. */
class AuthRepository(
    private val gateway: AuthGateway,
    private val api: ApiClient,
    private val store: SessionStore,
    private val installationId: suspend () -> String,
    private val scope: CoroutineScope,
) {
    val session: StateFlow<SessionStatus> =
        gateway.sessionStatus.stateIn(scope, SharingStarted.Eagerly, SessionStatus.Initializing)

    private val _recoveryPending = MutableStateFlow(false)

    /** True from a reset-password link until the new password is set, the user calls [dismissRecovery], or signs out. */
    val recoveryPending: StateFlow<Boolean> = _recoveryPending.asStateFlow()

    private val _lastLinkError = MutableStateFlow<String?>(null)

    /** The error code of the last link that could not be used (for example `otp_expired`), or null. */
    val lastLinkError: StateFlow<String?> = _lastLinkError.asStateFlow()

    private val _justConfirmed = MutableStateFlow(false)

    /** True after a confirm link signed the user in; the sign-in screen shows its banner once and calls [consumeConfirmed]. */
    val justConfirmed: StateFlow<Boolean> = _justConfirmed.asStateFlow()

    private val _sessionEnded = MutableStateFlow(false)

    /**
     * True once the server ended the session (a `SESSION_REVOKED` or `UNAUTHENTICATED` answer, or the kit dropping a
     * refresh the server rejected); the sign-in screen shows its notice and calls [consumeSessionEnded]. A sign-out
     * the person asked for never sets it, and neither does a cold start without a session.
     */
    val sessionEnded: StateFlow<Boolean> = _sessionEnded.asStateFlow()

    private val endMutex = Mutex()

    // Set inside endMutex when this repository ends the session itself, so the status watcher below does not take that
    // end for one the kit made. The watcher clears it on the NotAuthenticated it expected (or when a session arrives).
    private val endingLocally = AtomicBoolean(false)

    private val signedOutCallbacks = CopyOnWriteArrayList<suspend () -> Unit>()

    init {
        scope.launch {
            var previous: SessionStatus? = null
            gateway.sessionStatus.collect { status ->
                val wasSignedIn = previous is SessionStatus.Authenticated || previous == SessionStatus.RefreshFailure
                if (status == SessionStatus.NotAuthenticated && wasSignedIn && !endingLocally.getAndSet(false)) {
                    _sessionEnded.value = true
                }
                if (status is SessionStatus.Authenticated) endingLocally.set(false)
                previous = status
            }
        }
    }

    /** Called after every local sign-out (clear the acting role, forget the push registration). */
    fun addOnSignedOut(callback: suspend () -> Unit) {
        signedOutCallbacks += callback
    }

    suspend fun accessToken(): String? = gateway.currentAccessToken()

    suspend fun signIn(email: String, password: String): Result<Unit> = attempt { gateway.signInWithPassword(email, password) }

    suspend fun signUp(email: String, password: String): Result<SignUpOutcome> =
        attempt { gateway.signUp(email, password, "omnipilot://confirm") }

    suspend fun resetPassword(email: String): Result<Unit> = attempt { gateway.resetPassword(email, "omnipilot://reset-password") }

    suspend fun signInWithGoogle(idToken: String, nonce: String): Result<Unit> =
        attempt { gateway.signInWithGoogleIdToken(idToken, nonce) }

    /** After a code or desk sign-in: take the session the server minted. */
    suspend fun adoptVerified(session: SessionTokens) {
        gateway.importSession(session.access_token, session.refresh_token)
    }

    suspend fun setNewPassword(p: String): Result<Unit> = attempt {
        gateway.updatePassword(p)
        _recoveryPending.value = false
    }

    /** Hands a link from the intent to [handleLinkNow] without blocking the caller. */
    fun handleLink(uri: Uri) {
        scope.launch { handleLinkNow(uri) }
    }

    suspend fun handleLinkNow(uri: Uri) {
        val link = RecoveryLink.parse(uri) ?: return
        if (link.code != null) endCurrentSessionForLink()
        _lastLinkError.value = null
        if (link.kind == RecoveryLink.Kind.recovery) _recoveryPending.value = true
        val used = try {
            gateway.handleDeepLink(uri)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            false
        }
        if (!used) {
            // recoveryPending stays set for a failed recovery link: the new-password screen shows linkInvalid from
            // lastLinkError until the user leaves it with dismissRecovery().
            _lastLinkError.value = link.error ?: "link_invalid"
        } else if (link.kind == RecoveryLink.Kind.signup) {
            _justConfirmed.value = true
        }
    }

    /**
     * A link with a code is about to sign in as whoever requested the email, which may be another account than the one
     * signed in now. The session would go straight from one account to the other, so none of the sign-out clean-up
     * (push registration, retained screens) would run: do it first. The server call is skipped: the exchange replaces
     * the session, and a link with no code or an error never gets here, so it cannot sign anyone out.
     */
    private suspend fun endCurrentSessionForLink() {
        endMutex.withLock {
            if (gateway.sessionStatus.first() is SessionStatus.Authenticated) endLocally()
        }
    }

    /** Leaves the new-password screen without setting a password (after an invalid link, or on back). */
    fun dismissRecovery() {
        _recoveryPending.value = false
        _lastLinkError.value = null
    }

    fun consumeConfirmed() {
        _justConfirmed.value = false
    }

    fun consumeSessionEnded() {
        _sessionEnded.value = false
    }

    /** Tells the server this installation signed out (best effort), then ends the local session whatever the answer. */
    suspend fun signOut() {
        endMutex.withLock {
            // A sign-out that was in flight when we queued has finished by now: nothing is left to end or announce.
            if (gateway.sessionStatus.first() == SessionStatus.NotAuthenticated) return
            try {
                api.signOut(SignoutBody(installation_id = installationId()), Mutation(newIdempotencyKey()))
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // The server call is best effort: a session that cannot reach it must still end here.
            }
            endLocally()
        }
    }

    /** The ApiClient hook: an answer that says the session is over ends it locally (the server already knows). */
    fun onProblem(p: ApiProblem) {
        if (!endsSession(p.code)) return
        scope.launch {
            endMutex.withLock {
                // Read the gateway's own status inside the lock: `session` is a stateIn copy that lags it. A session
                // still loading from storage has nothing to end, and its stored copy may be valid.
                val status = gateway.sessionStatus.first()
                if (status == SessionStatus.NotAuthenticated || status == SessionStatus.Initializing) return@withLock
                _sessionEnded.value = true
                endLocally()
            }
        }
    }

    /** Only called inside [endMutex]. */
    private suspend fun endLocally() {
        endingLocally.set(true)
        _recoveryPending.value = false
        _justConfirmed.value = false
        try {
            gateway.signOutLocal()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // The gateway failed to end its own session (its logout request timed out, say): this app's session still
            // ends below, and an exception here would crash the scope that launched the sign-out.
        } finally {
            store.deleteSession()
            for (callback in signedOutCallbacks) {
                try {
                    callback()
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    // One failing hook must not keep the others from running.
                }
            }
        }
    }

    private inline fun <T> attempt(block: () -> T): Result<T> =
        try {
            Result.success(block())
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Result.failure(e)
        }
}
