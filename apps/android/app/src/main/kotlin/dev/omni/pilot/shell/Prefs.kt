package dev.omni.pilot.shell

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.CalendarView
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

    private fun calendarViewKey(role: ActingRole) = stringPreferencesKey("calendar-view-${role.wire}")

    /** The calendar view this device last used as [role], or null before a choice (or for a word this build does not know). */
    fun calendarView(role: ActingRole): Flow<CalendarView?> =
        dataStore.data.map { p -> CalendarView.entries.firstOrNull { it.name == p[calendarViewKey(role)] } }

    suspend fun setCalendarView(role: ActingRole, view: CalendarView) {
        dataStore.edit { it[calendarViewKey(role)] = view.name }
    }

    private fun calendarProviderKey(role: ActingRole) = stringPreferencesKey("calendar-provider-${role.wire}")

    /** Whose calendar this device last showed as [role] (a staff id), or null before a choice. */
    fun calendarProvider(role: ActingRole): Flow<String?> = dataStore.data.map { p -> p[calendarProviderKey(role)] }

    suspend fun setCalendarProvider(role: ActingRole, id: String) {
        dataStore.edit { it[calendarProviderKey(role)] = id }
    }

    /** Whether the notification permission was asked for already; it is asked once, on the device, whoever signs in. */
    val notificationPermissionAsked: Flow<Boolean> = dataStore.data.map { p -> p[permissionAskedKey] == true }

    suspend fun markNotificationPermissionAsked() {
        dataStore.edit { it[permissionAskedKey] = true }
    }
}
