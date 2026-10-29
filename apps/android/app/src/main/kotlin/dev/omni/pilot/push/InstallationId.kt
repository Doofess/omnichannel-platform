package dev.omni.pilot.push

import android.content.SharedPreferences
import java.util.UUID

/**
 * The random id of this installation, created on first use and kept across sign-outs (the server binds a device
 * registration to it). It lives in the same preference file earlier builds wrote, so an existing value is kept.
 */
class InstallationId(private val prefs: SharedPreferences) {
    suspend fun get(): String = synchronized(this) {
        prefs.getString(KEY, null) ?: UUID.randomUUID().toString().also { prefs.edit().putString(KEY, it).commit() }
    }

    private companion object {
        const val KEY = "installation_id"
    }
}
