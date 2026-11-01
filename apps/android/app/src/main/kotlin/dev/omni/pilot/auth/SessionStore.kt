package dev.omni.pilot.auth

import android.content.SharedPreferences
import android.util.Base64
import io.github.jan.supabase.auth.SessionManager
import io.github.jan.supabase.auth.exception.NoSessionFoundException
import io.github.jan.supabase.auth.user.UserSession
import kotlin.time.Instant
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * supabase-kt's session storage, with the session sealed by a [SecretBox] before it reaches SharedPreferences.
 * The user object is left out (supabase-kt reads it again after a refresh); a blob that cannot be opened reads as no session.
 */
class SessionStore(private val prefs: SharedPreferences, private val box: SecretBox) : SessionManager {
    @Serializable
    private class Stored(
        val accessToken: String,
        val refreshToken: String,
        val expiresIn: Long,
        val tokenType: String,
        val expiresAtEpochSeconds: Long,
        val type: String,
    )

    private val json = Json { ignoreUnknownKeys = true }

    override suspend fun saveSession(session: UserSession) {
        val stored = Stored(
            accessToken = session.accessToken,
            refreshToken = session.refreshToken,
            expiresIn = session.expiresIn,
            tokenType = session.tokenType,
            expiresAtEpochSeconds = session.expiresAt.epochSeconds,
            type = session.type,
        )
        val sealed = box.seal(json.encodeToString(Stored.serializer(), stored).toByteArray(Charsets.UTF_8))
        prefs.edit().putString(KEY, Base64.encodeToString(sealed, Base64.NO_WRAP)).commit()
    }

    override suspend fun loadSession(): UserSession {
        val text = prefs.getString(KEY, null) ?: throw NoSessionFoundException()
        val stored = try {
            val plain = box.open(Base64.decode(text, Base64.NO_WRAP))
            json.decodeFromString(Stored.serializer(), String(plain, Charsets.UTF_8))
        } catch (_: Exception) {
            throw NoSessionFoundException()
        }
        return UserSession(
            accessToken = stored.accessToken,
            refreshToken = stored.refreshToken,
            providerRefreshToken = null,
            providerToken = null,
            expiresIn = stored.expiresIn,
            tokenType = stored.tokenType,
            user = null,
            type = stored.type,
            expiresAt = Instant.fromEpochSeconds(stored.expiresAtEpochSeconds),
        )
    }

    override suspend fun deleteSession() {
        prefs.edit().remove(KEY).commit()
    }

    private companion object {
        const val KEY = "session.sealed.v1"
    }
}
