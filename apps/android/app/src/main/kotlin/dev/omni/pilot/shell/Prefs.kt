package dev.omni.pilot.shell

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.CalendarView
import dev.omni.pilot.gate.BranchMemory
import dev.omni.pilot.gate.GateState
import dev.omni.pilot.ui.theme.ThemePreference
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map

/**
 * Device-local choices: the theme, the role the person acts as at each branch and the branch last used. None is sent to
 * the server. [buildBranchId] is the branch this build was made for: the one place the old global role key still counts.
 */
class Prefs(private val dataStore: DataStore<Preferences>, private val buildBranchId: String = "") {
    private val themeKey = stringPreferencesKey("theme-preference")

    // Before branches, one role was kept for the whole phone. It is read for the build branch only, and the first per-branch write deletes it.
    private val legacyRoleKey = stringPreferencesKey("acting-role")
    private fun roleKey(accountId: String, branchId: String) = stringPreferencesKey("acting-role-$accountId-$branchId")
    private fun lastBranchKey(accountId: String) = stringPreferencesKey("last-branch-$accountId")
    private val permissionAskedKey = booleanPreferencesKey("notification-permission-asked")

    val themePreference: Flow<ThemePreference> = dataStore.data.map { p ->
        ThemePreference.entries.firstOrNull { it.name == p[themeKey] } ?: ThemePreference.system
    }

    suspend fun setTheme(theme: ThemePreference) {
        dataStore.edit { it[themeKey] = theme.name }
    }

    /**
     * The role [accountId] last acted as at [branchId], or null when none was chosen (or the stored word is not a role this
     * build knows). It stays through a sign-out: the next account has keys of its own and cannot inherit it.
     */
    fun actingRole(accountId: String, branchId: String): Flow<ActingRole?> = dataStore.data.map { p ->
        val word = p[roleKey(accountId, branchId)] ?: if (buildBranchId.isNotEmpty() && branchId == buildBranchId) p[legacyRoleKey] else null
        ActingRole.entries.firstOrNull { it.wire == word }
    }

    suspend fun setActingRole(accountId: String, branchId: String, role: ActingRole) {
        dataStore.edit {
            it[roleKey(accountId, branchId)] = role.wire
            it.remove(legacyRoleKey)
        }
    }

    /**
     * Removes the old phone-wide role key (the one before per-branch keys) at sign-out, so the next account at the build branch
     * does not start with the role of the one before. The per-account, per-branch roles and the last branches stay.
     */
    suspend fun clearLegacyActingRole() {
        dataStore.edit { it.remove(legacyRoleKey) }
    }

    /** The branch [accountId] last worked in on this phone, or null before one was chosen. It survives a sign-out. */
    fun lastBranch(accountId: String): Flow<String?> = dataStore.data.map { p -> p[lastBranchKey(accountId)] }

    suspend fun setLastBranch(accountId: String, branchId: String) {
        dataStore.edit { it[lastBranchKey(accountId)] = branchId }
    }

    /**
     * These preferences as the gate's [BranchMemory]. An object of its own, because Kotlin does not allow [lastBranch] as a Flow
     * and as a suspending read on the same class.
     */
    val branchMemory: BranchMemory = object : BranchMemory {
        override suspend fun lastBranch(accountId: String): String? = this@Prefs.lastBranch(accountId).first()
        override suspend fun setLastBranch(accountId: String, branchId: String) = this@Prefs.setLastBranch(accountId, branchId)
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

/**
 * The stored role of the gate's current account at its current branch ([pilotBranchId] while the gate names none); null while
 * nobody is signed in. It moves with a switch of branch and with a change of account.
 */
@OptIn(ExperimentalCoroutinesApi::class)
fun Prefs.actingRoleOf(gate: StateFlow<GateState>, pilotBranchId: String): Flow<ActingRole?> =
    gate.map { it.me?.account_id to (it.branchId ?: pilotBranchId) }
        .distinctUntilChanged()
        .flatMapLatest { (account, branch) -> if (account == null) flowOf(null) else actingRole(account, branch) }
