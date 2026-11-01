package dev.omni.pilot.account

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.model.FormOfAddress
import dev.omni.pilot.api.model.Language
import dev.omni.pilot.api.model.PreferencesBody
import dev.omni.pilot.api.patchPreferences
import dev.omni.pilot.auth.AuthRepository
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.gate.GateViewModel
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.shell.Prefs
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.ui.theme.ThemePreference
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** [error] is an [errorRef]. */
data class AccountState(val busy: Boolean = false, val error: String? = null)

/** The Account tab: language and form of address go to the server, theme and acting role stay on the device. */
class AccountViewModel(
    private val api: ApiClient,
    private val auth: AuthRepository,
    private val prefs: Prefs,
    private val gate: GateViewModel,
    private val scope: CoroutineScope,
    private val calls: IdempotentCall = IdempotentCall(),
) {
    private val _state = MutableStateFlow(AccountState())
    val state: StateFlow<AccountState> = _state.asStateFlow()
    private val inFlight = AtomicBoolean(false)

    val theme = prefs.themePreference
    val role = prefs.actingRole

    suspend fun setLanguage(lang: Lang) = patch("language:${lang.wire}") { v ->
        PreferencesBody(language = Language.valueOf(lang.name), expected_version = v)
    }

    suspend fun setForm(choice: Form) {
        val wire = when (choice) {
            Form.masculine -> FormOfAddress.masculine
            Form.feminine -> FormOfAddress.feminine
            Form.slash -> FormOfAddress.prefer_not_to_say
        }
        patch("form:$wire") { v -> PreferencesBody(form_of_address = wire, expected_version = v) }
    }

    suspend fun setTheme(theme: ThemePreference) = prefs.setTheme(theme)

    suspend fun setRole(role: ActingRole) = prefs.setActingRole(role)

    /**
     * Runs on the app scope, not the screen's: ending the session removes this screen from the composition, and a
     * rotation or theme switch during the server call must not cancel the sign-out half way either.
     */
    fun signOut() {
        scope.launch { auth.signOut() }
    }

    /** PATCH against the account version held by the gate; once on a version conflict it reads the account again and resends. */
    private suspend fun patch(signature: String, body: (Int) -> PreferencesBody) {
        if (!inFlight.compareAndSet(false, true)) return
        _state.update { AccountState(busy = true) }
        try {
            var version = gate.state.value.me?.account_version ?: return
            for (attempt in 0..1) {
                val expected = version
                try {
                    calls.run("prefs:$signature:$expected") { key -> api.patchPreferences(body(expected), Mutation(key)) }
                    gate.refreshMe()
                    return
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    if (attempt == 0 && e is ApiProblem && e.code == "VERSION_CONFLICT") {
                        gate.refreshMe()
                        val fresh = gate.state.value.me?.account_version
                        if (fresh != null) {
                            version = fresh
                            continue
                        }
                    }
                    _state.update { it.copy(error = errorRef(e)) }
                    return
                }
            }
        } finally {
            _state.update { it.copy(busy = false) }
            inFlight.set(false)
        }
    }
}
