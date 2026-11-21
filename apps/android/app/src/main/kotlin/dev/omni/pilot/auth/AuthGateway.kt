package dev.omni.pilot.auth

import kotlinx.coroutines.flow.Flow

/** What the app needs to know about the sign-in state; the supabase-kt status is mapped onto this. */
sealed interface SessionStatus {
    data class Authenticated(val userId: String) : SessionStatus

    data object NotAuthenticated : SessionStatus

    data object Initializing : SessionStatus

    data object RefreshFailure : SessionStatus
}

/** The narrow seam over the Supabase auth client, so the repository can be tested without it. */
interface AuthGateway {
    val sessionStatus: Flow<SessionStatus>

    /**
     * Takes the session the server minted. [expiresIn] is its lifetime in seconds as the server sent it: the kit needs it to see the
     * session as live (a session born expired is refreshed in the background and is not there yet when this returns).
     * When this returns, [currentAccessToken] gives the access token.
     */
    suspend fun importSession(access: String, refresh: String, expiresIn: Int)

    suspend fun signOutLocal()

    suspend fun currentAccessToken(): String?
}
