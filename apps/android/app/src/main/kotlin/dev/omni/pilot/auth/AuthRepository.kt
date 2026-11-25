package dev.omni.pilot.auth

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

private val BRANCH_ENDED_CODES = setOf("STAFF_ACCESS_OFF", "MEMBER_NOW_STAFF", "BRANCH_SIGNED_OUT")

/** Sign-in state, taking the session the server minted, and sign-out, over an [AuthGateway]. */
class AuthRepository(
    private val gateway: AuthGateway,
    private val api: ApiClient,
    private val store: SessionStore,
    private val installationId: suspend () -> String,
    private val scope: CoroutineScope,
) {
    val session: StateFlow<SessionStatus> =
        gateway.sessionStatus.stateIn(scope, SharingStarted.Eagerly, SessionStatus.Initializing)

    private val _sessionEnded = MutableStateFlow(false)

    /**
     * True once the server ended the session (a `SESSION_REVOKED`, `STAFF_ACCESS_OFF` or `UNAUTHENTICATED` answer, or the kit dropping a
     * refresh the server rejected); the sign-in screen shows its notice and calls [consumeSessionEnded]. A sign-out
     * the person asked for never sets it, and neither does a cold start without a session.
     */
    val sessionEnded: StateFlow<Boolean> = _sessionEnded.asStateFlow()

    private val _endReason = MutableStateFlow(SessionEndReason.Revoked)

    /** Why [sessionEnded] was raised; read with it. Back to [SessionEndReason.Revoked] once the notice is consumed. */
    val endReason: StateFlow<SessionEndReason> = _endReason.asStateFlow()

    private val _branchSignedOut = MutableStateFlow(false)

    /**
     * True once a manager's sign-out of this branch ended the session (`BRANCH_SIGNED_OUT`, S03): the person's own
     * sign-out path, so [sessionEnded] stays down and the remembered card stays. The sign-in screen shows the
     * `BRANCH_SIGNED_OUT` text until [consumeSessionEnded] (a code was sent).
     */
    val branchSignedOut: StateFlow<Boolean> = _branchSignedOut.asStateFlow()

    /**
     * Counts the sessions this repository has had: it moves when a session ends here and when a new one is taken. A
     * request reads it as it starts ([dev.omni.pilot.api.ApiClient]'s `sessionStamp`), so an answer that comes back after
     * a new code signed the person in again is known to belong to the session before and is not held against the new one.
     */
    val sessionStamp: Long get() = stamp.get()

    private val stamp = java.util.concurrent.atomic.AtomicLong(0L)

    private val endMutex = Mutex()

    // Set inside endMutex when this repository ends the session itself, so the status watcher below does not take that
    // end for one the kit made. The watcher clears it on the NotAuthenticated it expected (or when a session arrives).
    private val endingLocally = AtomicBoolean(false)

    private val signedOutCallbacks = CopyOnWriteArrayList<suspend () -> Unit>()
    private val sessionAdoptedCallbacks = CopyOnWriteArrayList<suspend () -> Unit>()

    @Volatile private var branchEnded: (suspend (code: String, stamp: Long) -> Boolean)? = null

    init {
        scope.launch {
            // A session in storage at start is one the person had, so the kit dropping it (its refresh refused: revoked,
            // or 90 days unused) is an end they did not ask for, though this run never saw it Authenticated.
            var signedIn = store.loadSessionOrNull() != null
            gateway.sessionStatus.collect { status ->
                when (status) {
                    is SessionStatus.Authenticated -> {
                        signedIn = true
                        endingLocally.set(false)
                    }
                    SessionStatus.RefreshFailure -> signedIn = true
                    SessionStatus.NotAuthenticated -> {
                        if (!endingLocally.getAndSet(false) && signedIn) _sessionEnded.value = true
                        signedIn = false
                    }
                    // auth-kt 3.8.0 sets Initializing on every Activity onStop as well as while it loads: it says nothing
                    // about whether a session is there (review I1).
                    SessionStatus.Initializing -> Unit
                }
            }
        }
    }

    /** Called after every local sign-out (forget the push registration, drop the kept lists and pictures). */
    fun addOnSignedOut(callback: suspend () -> Unit) {
        signedOutCallbacks += callback
    }

    /** Called at the end of every [adoptVerified]: a new session began, including one for the account already signed in. */
    fun addOnSessionAdopted(callback: suspend () -> Unit) {
        sessionAdoptedCallbacks += callback
    }

    /**
     * Installs the gate's answer to an end that concerns one branch: `STAFF_ACCESS_OFF`, `MEMBER_NOW_STAFF` and
     * `BRANCH_SIGNED_OUT` from [onProblem] go to [handler] first, with the [sessionStamp] of the request that met it. True means
     * the session is kept and nothing else runs; false (or no handler, or a handler that failed) takes the path
     * the code always took.
     */
    fun setBranchEnded(handler: suspend (code: String, stamp: Long) -> Boolean) {
        branchEnded = handler
    }

    suspend fun accessToken(): String? = gateway.currentAccessToken()

    /** After a code or desk sign-in: take the session the server minted. */
    suspend fun adoptVerified(session: SessionTokens) {
        // A new session begins here, before the gateway flips to Authenticated (the gate's read starts on that): answers
        // to requests that started before are about the session before.
        stamp.incrementAndGet()
        gateway.importSession(session.access_token, session.refresh_token, session.expires_in)
        for (callback in sessionAdoptedCallbacks) {
            try {
                callback()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // One failing hook must not keep the others from running.
            }
        }
    }

    fun consumeSessionEnded() {
        _sessionEnded.value = false
        _branchSignedOut.value = false
        _endReason.value = SessionEndReason.Revoked
    }

    /**
     * `/me` says this branch's staff access is off and there is no member part (D499): the session ends with the
     * access-off notice, whatever the stored token still says. Nothing to end when there is no session.
     */
    suspend fun endForAccessOff() {
        endMutex.withLock {
            val status = gateway.sessionStatus.first()
            if (status == SessionStatus.NotAuthenticated || status == SessionStatus.Initializing) return
            _endReason.value = SessionEndReason.AccessOff
            _sessionEnded.value = true
            // Close the server session and this installation's push token first, best effort and without an acting role
            // (the call carries none): whatever it answers, the session still ends here and nothing retries.
            try {
                api.signOut(SignoutBody(installation_id = installationId()), Mutation(newIdempotencyKey()))
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
            }
            endLocally()
        }
    }

    /**
     * A manager signed the person out of this branch (S03): `BRANCH_SIGNED_OUT` on a request, or `/me` showing
     * `signed_out` for the app's branch. The person's own sign-out: the session ends locally, [branchSignedOut] goes up
     * and [sessionEnded] does not, so the remembered card stays and a tap on it sends a code (D455). Like [signOut] and
     * [endForAccessOff] it first tells the server (best effort, no acting role), which closes the server session and this
     * installation's push token. An answer to that call that is a problem reaches [onProblem] while the lock is held; it
     * waits, finds the session gone and does nothing, so the flag stays and the card is kept. [stamp] is the [sessionStamp] the evidence came from; if a newer session
     * has begun since, the evidence is about the session before and nothing happens.
     */
    suspend fun endForBranchSignedOut(stamp: Long = ApiProblem.NO_STAMP) {
        endMutex.withLock {
            val status = gateway.sessionStatus.first()
            if (status == SessionStatus.NotAuthenticated || status == SessionStatus.Initializing) return
            if (stamp != ApiProblem.NO_STAMP && stamp != sessionStamp) return
            try {
                api.signOut(SignoutBody(installation_id = installationId()), Mutation(newIdempotencyKey()))
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Best effort: whatever the server answers, the session still ends here and nothing retries.
            }
            // Raised only now, right before the session ends: a sign-out cut short by cancellation leaves no notice
            // behind for a session that is still alive.
            _branchSignedOut.value = true
            endLocally()
        }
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
        if (!signsPersonOut(p.code) && !endsSession(p.code)) return
        val handler = branchEnded.takeIf { p.code in BRANCH_ENDED_CODES }
        scope.launch {
            if (handler != null) {
                val kept = try {
                    handler(p.code, p.sessionStamp)
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    false
                }
                if (kept) return@launch
            }
            endFor(p)
        }
    }

    private suspend fun endFor(p: ApiProblem) {
        if (signsPersonOut(p.code)) {
            endForBranchSignedOut(p.sessionStamp)
            return
        }
        endMutex.withLock {
            // Read the gateway's own status inside the lock: `session` is a stateIn copy that lags it. A session
            // still loading from storage has nothing to end, and its stored copy may be valid.
            val status = gateway.sessionStatus.first()
            if (status == SessionStatus.NotAuthenticated || status == SessionStatus.Initializing) return@withLock
            _endReason.value = endReasonOf(p.code)
            _sessionEnded.value = true
            endLocally()
        }
    }

    /** Only called inside [endMutex]. */
    private suspend fun endLocally() {
        stamp.incrementAndGet()
        endingLocally.set(true)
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
}
