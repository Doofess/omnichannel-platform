package dev.omni.pilot

import android.app.Application
import android.content.Context
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.preferencesDataStoreFile
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.auth.AuthRepository
import dev.omni.pilot.auth.KeystoreSecretBox
import dev.omni.pilot.auth.SessionStore
import dev.omni.pilot.auth.SupabaseAuthGateway
import dev.omni.pilot.auth.createSupabase
import dev.omni.pilot.gate.GateViewModel
import dev.omni.pilot.shell.AppServices
import dev.omni.pilot.shell.Prefs
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

/**
 * Holder for app-wide singletons; later tasks add their members here. Members are lazy so that nothing touches the
 * Keystore or builds a Supabase client until it is first used.
 */
class AppGraph(val app: Application) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    private val sessionStore by lazy {
        SessionStore(app.getSharedPreferences("omni.session", Context.MODE_PRIVATE), KeystoreSecretBox())
    }

    /** Created once and kept across sign-outs; the server binds a device registration to it. */
    private val installationId: suspend () -> String = {
        val prefs = app.getSharedPreferences("omni.installation", Context.MODE_PRIVATE)
        prefs.getString("installation_id", null) ?: UUID.randomUUID().toString().also {
            prefs.edit().putString("installation_id", it).commit()
        }
    }

    // The two refer to each other only inside lambdas, so lazy construction cannot loop.
    val api: ApiClient by lazy {
        ApiClient(
            baseUrl = BuildInfo.apiUrl,
            client = okhttp3.OkHttpClient(),
            tokens = { authRepository.accessToken() },
            onProblem = { authRepository.onProblem(it) },
        )
    }

    val authRepository: AuthRepository by lazy {
        AuthRepository(
            gateway = SupabaseAuthGateway(createSupabase(BuildInfo, sessionStore)),
            api = api,
            store = sessionStore,
            installationId = installationId,
            scope = scope,
        ).also { repo ->
            // The next account must not inherit the acting role.
            repo.addOnSignedOut { prefs.clearActingRole() }
        }
    }

    val prefs: Prefs by lazy {
        Prefs(PreferenceDataStoreFactory.create(scope = scope) { app.preferencesDataStoreFile("omni_prefs") })
    }

    val gate: GateViewModel by lazy { GateViewModel(authRepository, api, BuildInfo.pilotBranchId, scope) }

    val services: AppServices by lazy {
        AppServices(
            api = api, auth = authRepository, gate = gate, prefs = prefs,
            pilotBranchId = BuildInfo.pilotBranchId, googleClientId = BuildInfo.googleWebClientId,
            scope = scope, clock = System::currentTimeMillis,
        )
    }
}
