package dev.omni.pilot.auth

import android.net.Uri
import kotlinx.coroutines.flow.Flow

/** What the app needs to know about the sign-in state; the supabase-kt status is mapped onto this. */
sealed interface SessionStatus {
    data class Authenticated(val userId: String, val fromDeepLink: Boolean = false) : SessionStatus

    data object NotAuthenticated : SessionStatus

    data object Initializing : SessionStatus

    data object RefreshFailure : SessionStatus
}

enum class SignUpOutcome { ConfirmEmail, SignedIn }

/** The narrow seam over the Supabase auth client, so the repository can be tested without it. */
interface AuthGateway {
    val sessionStatus: Flow<SessionStatus>

    suspend fun signInWithPassword(email: String, password: String)

    suspend fun signUp(email: String, password: String, redirectTo: String): SignUpOutcome

    suspend fun resetPassword(email: String, redirectTo: String)

    suspend fun signInWithGoogleIdToken(idToken: String, nonce: String)

    suspend fun importSession(access: String, refresh: String)

    suspend fun refreshSession()

    suspend fun updatePassword(new: String)

    suspend fun signOutLocal()

    suspend fun currentAccessToken(): String?

    /** Exchanges the code or imports the tokens of an `omnipilot://` link; false when the link carries neither. */
    suspend fun handleDeepLink(uri: Uri): Boolean
}
