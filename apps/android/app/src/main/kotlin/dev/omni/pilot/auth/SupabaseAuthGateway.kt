package dev.omni.pilot.auth

import android.net.Uri
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.SignOutScope
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.auth.providers.Google
import io.github.jan.supabase.auth.providers.builtin.Email
import io.github.jan.supabase.auth.providers.builtin.IDToken
import io.github.jan.supabase.auth.status.SessionSource
import io.github.jan.supabase.auth.status.SessionStatus as KitStatus
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlin.time.Clock
import kotlin.time.Duration.Companion.seconds

/** [AuthGateway] over supabase-kt 3.8.0. Links are parsed here (the kit serves one host only) and then exchanged or imported. */
class SupabaseAuthGateway(private val client: SupabaseClient) : AuthGateway {
    private val auth get() = client.auth

    private companion object {
        val REFRESH_MARGIN = 45.seconds
    }

    override val sessionStatus: Flow<SessionStatus> = auth.sessionStatus.map { status ->
        when (status) {
            is KitStatus.Authenticated ->
                SessionStatus.Authenticated(status.session.user?.id.orEmpty(), fromDeepLink = status.source is SessionSource.External)
            is KitStatus.NotAuthenticated -> SessionStatus.NotAuthenticated
            is KitStatus.RefreshFailure -> SessionStatus.RefreshFailure
            else -> SessionStatus.Initializing
        }
    }

    override suspend fun signInWithPassword(email: String, password: String) {
        auth.signInWith(Email) {
            this.email = email
            this.password = password
        }
    }

    override suspend fun signUp(email: String, password: String, redirectTo: String): SignUpOutcome {
        // A user object back means a confirmation mail was sent; null means the project signed the user in directly.
        val pending = auth.signUpWith(Email, redirectUrl = redirectTo) {
            this.email = email
            this.password = password
        }
        return if (pending != null) SignUpOutcome.ConfirmEmail else SignUpOutcome.SignedIn
    }

    override suspend fun resetPassword(email: String, redirectTo: String) {
        auth.resetPasswordForEmail(email, redirectUrl = redirectTo)
    }

    override suspend fun signInWithGoogleIdToken(idToken: String, nonce: String) {
        auth.signInWith(IDToken) {
            this.provider = Google
            this.idToken = idToken
            this.nonce = nonce
        }
    }

    override suspend fun importSession(access: String, refresh: String) {
        auth.importAuthToken(access, refresh)
    }

    override suspend fun refreshSession() {
        auth.refreshCurrentSession()
    }

    override suspend fun updatePassword(new: String) {
        auth.updateUser { password = new }
    }

    /**
     * The kit's local sign-out still posts `/logout?scope=local` before it clears its stored session, so a slow or
     * unreachable server throws and leaves the session in place. The session must end here either way.
     */
    override suspend fun signOutLocal() {
        try {
            auth.signOut(SignOutScope.LOCAL)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            auth.clearSession()
        }
    }

    /**
     * The token for the next call. Waits for the stored session to load, and refreshes one that is expired or about to
     * be (the kit's own accessor does neither), so a call is not sent with a stale JWT and answered 401.
     */
    override suspend fun currentAccessToken(): String? {
        auth.awaitInitialization()
        val session = auth.currentSessionOrNull() ?: return null
        if (session.expiresAt - Clock.System.now() < REFRESH_MARGIN) {
            try {
                auth.refreshCurrentSession()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Offline or a transient error: send what we have; the server decides, and a later call retries the refresh.
            }
        }
        return auth.currentAccessTokenOrNull()
    }

    override suspend fun handleDeepLink(uri: Uri): Boolean {
        val link = RecoveryLink.parse(uri) ?: return false
        if (link.error != null) return false
        // Only a PKCE code is exchanged (see RecoveryLink): it fails unless this device holds the matching verifier.
        val code = link.code ?: return false
        return try {
            auth.exchangeCodeForSession(code)
            true
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            false
        }
    }
}
