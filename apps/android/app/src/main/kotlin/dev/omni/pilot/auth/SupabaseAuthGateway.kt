package dev.omni.pilot.auth

import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.SignOutScope
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.auth.status.SessionStatus as KitStatus
import kotlin.time.Clock
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

/** [AuthGateway] over supabase-kt 3.8.0: it holds the session the server minted and refreshes it. */
class SupabaseAuthGateway(private val client: SupabaseClient) : AuthGateway {
    private val auth get() = client.auth

    private companion object {
        val REFRESH_MARGIN = 45.seconds
    }

    override val sessionStatus: Flow<SessionStatus> = auth.sessionStatus.map { status ->
        when (status) {
            is KitStatus.Authenticated ->
                SessionStatus.Authenticated(status.session.user?.id.orEmpty())
            is KitStatus.NotAuthenticated -> SessionStatus.NotAuthenticated
            is KitStatus.RefreshFailure -> SessionStatus.RefreshFailure
            else -> SessionStatus.Initializing
        }
    }

    override suspend fun importSession(access: String, refresh: String) {
        auth.importAuthToken(access, refresh)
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
}
