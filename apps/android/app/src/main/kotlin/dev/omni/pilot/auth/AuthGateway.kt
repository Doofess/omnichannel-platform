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

    suspend fun importSession(access: String, refresh: String)

    suspend fun signOutLocal()

    suspend fun currentAccessToken(): String?
}
