package dev.omni.pilot.auth

import android.app.Activity
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import java.security.MessageDigest
import java.security.SecureRandom

sealed interface GoogleIdResult {
    /** [rawNonce] goes to Supabase; Google received its SHA-256. */
    class Token(val idToken: String, val rawNonce: String) : GoogleIdResult {
        override fun toString() = "Token(<redacted>)"
    }

    data object Cancelled : GoogleIdResult
}

/** Google sign-in through Credential Manager; the id token is exchanged with Supabase by [AuthRepository]. */
class GoogleSignIn(private val activity: Activity, private val webClientId: String) {
    suspend fun idToken(): GoogleIdResult {
        val rawNonce = randomNonce()
        val option = GetGoogleIdOption.Builder()
            .setServerClientId(webClientId)
            .setFilterByAuthorizedAccounts(false)
            .setNonce(sha256Hex(rawNonce))
            .build()
        val request = GetCredentialRequest(listOf(option))
        return try {
            val credential = CredentialManager.create(activity).getCredential(activity, request).credential
            GoogleIdResult.Token(GoogleIdTokenCredential.createFrom(credential.data).idToken, rawNonce)
        } catch (_: NoCredentialException) {
            GoogleIdResult.Cancelled
        } catch (_: GetCredentialCancellationException) {
            GoogleIdResult.Cancelled
        }
    }

    private companion object {
        fun randomNonce(): String = ByteArray(32).also { SecureRandom().nextBytes(it) }.toHex()

        fun sha256Hex(s: String): String = MessageDigest.getInstance("SHA-256").digest(s.toByteArray(Charsets.UTF_8)).toHex()

        fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it) }
    }
}
