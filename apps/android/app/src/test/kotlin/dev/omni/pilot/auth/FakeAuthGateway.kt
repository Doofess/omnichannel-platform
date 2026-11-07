package dev.omni.pilot.auth

import android.net.Uri
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow

/** A scripted [AuthGateway]: records calls and flips [status] the way the real one does. */
class FakeAuthGateway(initial: SessionStatus = SessionStatus.NotAuthenticated) : AuthGateway {
    val status = MutableStateFlow(initial)
    override val sessionStatus: Flow<SessionStatus> = status

    val calls: MutableList<String> = java.util.concurrent.CopyOnWriteArrayList()
    var signInError: Throwable? = null
    var signUpOutcome = SignUpOutcome.ConfirmEmail
    var deepLinkResult = true
    var accessToken: String? = "jwt-1"

    /** When set, [signOutLocal] suspends on it before the status flips, to hold a sign-out in flight. */
    var signOutGate: CompletableDeferred<Unit>? = null

    /** When set, [signOutLocal] throws it (after recording the call), like a logout request that fails. */
    var signOutLocalError: Throwable? = null

    override suspend fun signInWithPassword(email: String, password: String) {
        calls += "signIn:$email"
        signInError?.let { throw it }
        status.value = SessionStatus.Authenticated("u1")
    }

    override suspend fun signUp(email: String, password: String, redirectTo: String): SignUpOutcome {
        calls += "signUp:$email:$redirectTo"
        if (signUpOutcome == SignUpOutcome.SignedIn) status.value = SessionStatus.Authenticated("u1")
        return signUpOutcome
    }

    override suspend fun resetPassword(email: String, redirectTo: String) {
        calls += "reset:$email:$redirectTo"
    }

    override suspend fun signInWithGoogleIdToken(idToken: String, nonce: String) {
        calls += "google:$nonce"
        status.value = SessionStatus.Authenticated("u1")
    }

    /** When set, [importSession] suspends on it (after recording the call) before the status flips. */
    @Volatile var importGate: CompletableDeferred<Unit>? = null

    override suspend fun importSession(access: String, refresh: String) {
        calls += "import:$access:$refresh"
        importGate?.await()
        status.value = SessionStatus.Authenticated("u1")
    }

    override suspend fun refreshSession() {
        calls += "refresh"
    }

    override suspend fun updatePassword(new: String) {
        calls += "updatePassword"
    }

    override suspend fun signOutLocal() {
        calls += "signOutLocal"
        signOutLocalError?.let { throw it }
        signOutGate?.await()
        status.value = SessionStatus.NotAuthenticated
    }

    override suspend fun currentAccessToken(): String? = accessToken

    override suspend fun handleDeepLink(uri: Uri): Boolean {
        calls += "link:$uri"
        return deepLinkResult
    }
}
