package dev.omni.pilot.shell

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.ui.theme.ThemePreference
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

/** Device-local choices: the theme and the role the person acts as. Neither is sent to the server. */
class Prefs(private val dataStore: DataStore<Preferences>) {
    private val themeKey = stringPreferencesKey("theme-preference")
    private val roleKey = stringPreferencesKey("acting-role")
    private val permissionAskedKey = booleanPreferencesKey("notification-permission-asked")

    val themePreference: Flow<ThemePreference> = dataStore.data.map { p ->
        ThemePreference.entries.firstOrNull { it.name == p[themeKey] } ?: ThemePreference.system
    }

    suspend fun setTheme(theme: ThemePreference) {
        dataStore.edit { it[themeKey] = theme.name }
    }

    /** The stored role, or null when none was chosen (or the stored word is not a role this build knows). */
    val actingRole: Flow<ActingRole?> = dataStore.data.map { p -> ActingRole.entries.firstOrNull { it.wire == p[roleKey] } }

    suspend fun setActingRole(role: ActingRole) {
        dataStore.edit { it[roleKey] = role.wire }
    }

    /** Called after every sign-out: the next account must not inherit the role. */
    suspend fun clearActingRole() {
        dataStore.edit { it.remove(roleKey) }
    }

    /** Whether the notification permission was asked for already; it is asked once, on the device, whoever signs in. */
    val notificationPermissionAsked: Flow<Boolean> = dataStore.data.map { p -> p[permissionAskedKey] == true }

    suspend fun markNotificationPermissionAsked() {
        dataStore.edit { it[permissionAskedKey] = true }
    }
}
