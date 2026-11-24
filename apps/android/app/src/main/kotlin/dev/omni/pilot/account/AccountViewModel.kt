package dev.omni.pilot.account

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.model.DetailsKind
import dev.omni.pilot.api.localities
import dev.omni.pilot.api.model.Language
import dev.omni.pilot.api.model.Locality
import dev.omni.pilot.api.model.MyContactBody
import dev.omni.pilot.api.patchMyDetails
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.AddressDraft
import dev.omni.pilot.ui.PersonDetails
import dev.omni.pilot.ui.addressChanged
import dev.omni.pilot.ui.addressErrors
import dev.omni.pilot.ui.toValues
import dev.omni.pilot.members.MemberChanges
import dev.omni.pilot.api.model.PreferencesBody
import dev.omni.pilot.api.patchPreferences
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.auth.AuthRepository
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.requests.RequestChanges
import dev.omni.pilot.gate.GateViewModel
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.shell.Prefs
import dev.omni.pilot.shell.actingRoleOf
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.ui.theme.ThemePreference
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** [error] is an [errorRef]. [fieldErrors] maps `email`, `city_code`, `street` or `house_number` to the catalog key of its message; [saved] is set after a contact save. */
data class AccountState(
    val busy: Boolean = false,
    val error: String? = null,
    val fieldErrors: Map<String, String> = emptyMap(),
    val saved: Boolean = false,
)

/** The id a language change announces on [MemberChanges]: it matches no member, and every list that watches changes reads again. */
const val LANGUAGE_CHANGED = "language"

/** The Account tab: language and form of address go to the server, theme and acting role stay on the device. */
class AccountViewModel(
    private val api: ApiClient,
    private val auth: AuthRepository,
    private val prefs: Prefs,
    private val gate: GateViewModel,
    private val pilotBranchId: String,
    private val scope: CoroutineScope,
    private val calls: IdempotentCall = IdempotentCall(),
) {
    private val _state = MutableStateFlow(AccountState())
    val state: StateFlow<AccountState> = _state.asStateFlow()

    private val _localities = MutableStateFlow<List<Locality>?>(null)

    /** The government's list of localities for the address fields; null while it loads or when loading failed. */
    val localities: StateFlow<List<Locality>?> = _localities.asStateFlow()
    private val inFlight = AtomicBoolean(false)

    // The account version the server refused, and its error, while the re-read that should have replaced it failed.
    private var refused: Int? = null
    private var refusedError: String? = null

    val theme = prefs.themePreference

    /** The role stored for the gate's current account and branch ([pilotBranchId] while the gate names none). */
    val role: Flow<ActingRole?> = prefs.actingRoleOf(gate.state, pilotBranchId)

    suspend fun setLanguage(lang: Lang) {
        patch("language:${lang.wire}") { v ->
            PreferencesBody(language = Language.valueOf(lang.name), expected_version = v)
        }
        // Names come in the viewer's language, so whatever shows a name reads again: the member lists, the calendar, Home
        // and the open appointment and tour pages, and the requests (the staff list reads on a language change itself).
        if (_state.value.error == null) {
            MemberChanges.changed(LANGUAGE_CHANGED)
            AppointmentChanges.changedAll()
            RequestChanges.changed(LANGUAGE_CHANGED)
        }
    }

    /**
     * Reads the list of localities once for this screen. A failed read leaves the address fields usable (the address can still be
     * cleared) and shows the failed load as the screen's own error.
     */
    suspend fun loadLocalities() {
        if (_localities.value != null) return
        try {
            _localities.value = api.localities().localities
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = errorRef(e)) }
        }
    }

    /** The field's own error goes away as soon as it is edited again. */
    fun editedContact() = _state.update { if (it.fieldErrors.isEmpty() && !it.saved) it else it.copy(fieldErrors = emptyMap(), saved = false) }

    /**
     * Sends what changed of the person's own email and (staff only) home address with `PATCH /me/details` (D467). The shared rules
     * decide first: a staff member's email cannot be emptied, a member's email can (it is sent as an explicit null), and a member has
     * no home address. A staff member's address may be cleared (`"home_address":null`, D505); a filled one needs its tree (the city
     * for a street, both for a house number) unless it equals the stored one, and city text typed and not picked is resolved against
     * the list first. On `VERSION_CONFLICT` the account is read again once and the write goes out with the fresh version. After a
     * save the account is read again, so the screen shows what is stored.
     */
    suspend fun saveContact(email: String, address: AddressDraft) {
        if (!inFlight.compareAndSet(false, true)) return
        _state.update { AccountState(busy = true) }
        try {
            val me = gate.state.value.me ?: return
            val details = me.details ?: return
            val staff = details.kind == DetailsKind.staff
            val newEmail = email.trim()
            val stored = details.home_address.toValues()
            val newAddress = address.withExactCity(_localities.value)
            val emailChanged = newEmail != details.email.orEmpty()
            val addressChanged = staff && addressChanged(newAddress, stored)
            if (!emailChanged && !addressChanged) return
            val errors = linkedMapOf<String, String>()
            if (emailChanged) {
                if (newEmail.isEmpty()) {
                    if (staff) errors["email"] = K.DETAILS_REQUIRED
                } else if (!PersonDetails.isEmail(newEmail)) {
                    errors["email"] = K.DETAILS_EMAIL_INVALID
                }
            }
            if (addressChanged) errors.putAll(addressErrors(newAddress, stored))
            if (errors.isNotEmpty()) {
                _state.update { it.copy(fieldErrors = errors) }
                return
            }
            val clearEmail = emailChanged && newEmail.isEmpty()
            val addressBody = if (addressChanged) newAddress.body() else null
            val clearAddress = addressChanged && addressBody == null
            var version = me.account_version
            for (attempt in 0..1) {
                val body = MyContactBody(
                    email = newEmail.takeIf { emailChanged && it.isNotEmpty() },
                    home_address = addressBody,
                    expected_version = version,
                )
                try {
                    calls.run("contact:$body:$clearEmail:$clearAddress") { key -> api.patchMyDetails(body, Mutation(key), clearEmail, clearAddress) }
                    gate.refreshMe()
                    _state.update { it.copy(saved = true) }
                    Feedback.show(K.FEEDBACK_SAVED)
                    return
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    if (attempt == 0 && e is ApiProblem && e.code == "VERSION_CONFLICT") {
                        gate.refreshMe()
                        val fresh = gate.state.value.me?.account_version
                        // A conflict means the server holds another version: the same one back is a failed read.
                        if (fresh != null && fresh != version) {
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

    suspend fun setTheme(theme: ThemePreference) = prefs.setTheme(theme)

    suspend fun setRole(role: ActingRole) {
        val state = gate.state.value
        val account = state.me?.account_id ?: return
        prefs.setActingRole(account, state.branchId ?: pilotBranchId, role)
    }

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
            if (version == refused) {
                // The last conflict's re-read failed: read again, and send nothing until the version is a new one.
                gate.refreshMe()
                version = gate.state.value.me?.account_version ?: return
                if (version == refused) {
                    _state.update { it.copy(error = refusedError) }
                    return
                }
            }
            for (attempt in 0..1) {
                val expected = version
                try {
                    calls.run("prefs:$signature:$expected") { key -> api.patchPreferences(body(expected), Mutation(key)) }
                    refused = null
                    gate.refreshMe()
                    return
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    if (e is ApiProblem && e.code == "VERSION_CONFLICT") {
                        if (attempt == 0) {
                            gate.refreshMe()
                            val fresh = gate.state.value.me?.account_version
                            // A conflict means the server holds another version: the same one back is a failed read.
                            if (fresh != null && fresh != expected) {
                                version = fresh
                                continue
                            }
                        }
                        // The retry's own conflict counts too: the next press must read first.
                        refused = expected
                        refusedError = errorRef(e)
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
