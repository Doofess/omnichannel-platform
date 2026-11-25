package dev.omni.pilot

import android.app.Application
import android.content.Context
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.preferencesDataStoreFile
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.TimingInterceptor
import dev.omni.pilot.appointments.detail.AndroidExternalLinks
import dev.omni.pilot.auth.AuthRepository
import dev.omni.pilot.auth.KeystoreSecretBox
import dev.omni.pilot.auth.SealedRememberedAccountStore
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.auth.SessionStore
import dev.omni.pilot.auth.SupabaseAuthGateway
import dev.omni.pilot.auth.createSupabase
import dev.omni.pilot.gate.GateViewModel
import dev.omni.pilot.inbox.NotificationTap
import dev.omni.pilot.media.DiskImageCache
import dev.omni.pilot.media.PdfFile
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.media.clearPicturesOnSessionEnd
import dev.omni.pilot.members.MemberListCache
import dev.omni.pilot.members.clearMemberListsOnSessionEnd
import dev.omni.pilot.onboarding.ApiRememberedBranchSource
import dev.omni.pilot.onboarding.ApiRememberedPhotoSource
import dev.omni.pilot.onboarding.DeskTicketStore
import dev.omni.pilot.onboarding.RememberedAccountKeeper
import dev.omni.pilot.onboarding.forgetRememberedOnSessionEnd
import dev.omni.pilot.push.FcmTokenSource
import dev.omni.pilot.push.InstallationId
import dev.omni.pilot.push.NotificationPermission
import dev.omni.pilot.push.PushRegistrar
import dev.omni.pilot.shell.AppServices
import dev.omni.pilot.shell.Prefs
import dev.omni.pilot.shell.actingRoleOf
import dev.omni.pilot.upload.MediaPrep
import dev.omni.pilot.upload.storageClient
import dev.omni.pilot.upload.sweepMediaTemp
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/**
 * Holder for app-wide singletons; later tasks add their members here. Members are lazy so that nothing touches the
 * Keystore or builds a Supabase client until it is first used.
 */
/** [pushEnabled]: a Firebase app was started, so the device registers for push; without it push stays off. */
class AppGraph(val app: Application, private val pushEnabled: Boolean = false) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    private val sessionStore by lazy {
        SessionStore(app.getSharedPreferences("omni.session", Context.MODE_PRIVATE), KeystoreSecretBox())
    }

    /** The open desk sign-in ticket, sealed: it must survive a killed process, so the same reference shows after a restart. */
    private val deskTickets by lazy {
        DeskTicketStore(app.getSharedPreferences("omni.desk", Context.MODE_PRIVATE), KeystoreSecretBox())
    }

    /** The last account that signed in on this phone, sealed; read once here so the sign-in screen opens on its card (L19, D455). */
    private val remembered by lazy {
        SealedRememberedAccountStore(app.getSharedPreferences("omni.remembered", Context.MODE_PRIVATE), KeystoreSecretBox())
    }

    /** Created once and kept across sign-outs; the server binds a device registration to it. */
    private val installation by lazy { InstallationId(app.getSharedPreferences("omni.installation", Context.MODE_PRIVATE)) }
    private val installationId: suspend () -> String = { installation.get() }

    /** A tapped push notification waiting for the signed-in shell to open it. */
    private val pendingTap = MutableStateFlow<NotificationTap?>(null)

    /** One HTTP client for the API and for picture downloads. */
    private val http by lazy {
        okhttp3.OkHttpClient.Builder()
            .apply { if (BuildInfo.debug) addInterceptor(TimingInterceptor { android.util.Log.i("omni-timing", it) }) }
            .build()
    }

    /** The kept Members list (D470): memory only, so it is never on disk. Sign-out and session end empty it. */
    val memberLists = MemberListCache()

    /**
     * Stored pictures: decoded in memory, and the downloaded bytes also in `cacheDir/images/`, at most 50 MB, for the
     * signed-in user only (D430). The signed links need no bearer.
     */
    val images: RemoteImages by lazy {
        RemoteImages(
            http,
            disk = DiskImageCache(File(app.cacheDir, "images")),
            owner = { imageOwner(authRepository.session.value) },
        )
    }

    /** PDF certificates stream into `cacheDir/pdf-view/` and are deleted by the viewer; leftovers go at app start. */
    val pdf: PdfFile by lazy { PdfFile(http, File(app.cacheDir, "pdf-view")) }

    /** Copies picked pictures into `cacheDir/media-prep/` and prepares them; reads picker Uris on the application context. */
    val prep: MediaPrep by lazy {
        MediaPrep(open = { app.contentResolver.openInputStream(it) }, dir = File(app.cacheDir, "media-prep").also { it.mkdirs() })
    }

    /** The Storage PUT client: separate from [http], with no interceptors, so no API credential can ride along. */
    val storage: okhttp3.OkHttpClient by lazy { storageClient() }

    init {
        scope.launch(Dispatchers.IO) {
            pdf.sweep()
            sweepMediaTemp(app.cacheDir)
        }
    }

    // The two refer to each other only inside lambdas, so lazy construction cannot loop.
    val api: ApiClient by lazy {
        ApiClient(
            baseUrl = BuildInfo.apiUrl,
            client = http,
            tokens = { authRepository.accessToken() },
            onProblem = { authRepository.onProblem(it) },
            sessionStamp = { authRepository.sessionStamp },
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
            // The acting role is kept per account and branch, so the next account cannot inherit it and nothing is cleared.
            // A tap meant for the account that just left must not open for the next one; the registration is forgotten.
            repo.addOnSignedOut { pendingTap.value = null }
            repo.addOnSignedOut { push.onSignedOut() }
            // A new code proof inside a signed-in session leaves the auth status as it was: register the token again.
            repo.addOnSessionAdopted { push.newSession() }
            // Pictures of the account that just left must not show for the next one.
            repo.addOnSignedOut { images.clear() }
            // A session the auth kit ends by itself never runs the hooks above, but it raises this flag.
            clearPicturesOnSessionEnd(repo.sessionEnded, images, scope)
            // The kept Members list (D470) goes the same ways: sign-out, and a session the kit ends by itself.
            repo.addOnSignedOut { memberLists.clear() }
            // The phone-wide role of before the per-branch keys belongs to the person who signs out, not to the next account.
            repo.addOnSignedOut { prefs.clearLegacyActingRole() }
            clearMemberListsOnSessionEnd(repo.sessionEnded, memberLists, scope)
            // So does the remembered account (D455): a revoked lost phone must not show who used it. A sign-out keeps it.
            forgetRememberedOnSessionEnd(repo.sessionEnded, remembered, scope)
        }
    }

    val prefs: Prefs by lazy {
        Prefs(PreferenceDataStoreFactory.create(scope = scope) { app.preferencesDataStoreFile("omni_prefs") }, BuildInfo.pilotBranchId)
    }

    val push: PushRegistrar by lazy {
        PushRegistrar(api, authRepository, installationId, FcmTokenSource(app), { NotificationPermission.state(app) }, scope)
    }

    /** Starts keeping the push registration current; only when Firebase is running. */
    fun startPush() {
        if (pushEnabled) push.start()
    }

    fun onNotificationTap(tap: NotificationTap) {
        pendingTap.value = tap
    }

    /** The gate's first use starts the keeper that keeps [remembered] current from `/me`; no screen starts it. */
    val gate: GateViewModel by lazy {
        GateViewModel(authRepository, api, BuildInfo.pilotBranchId, prefs.branchMemory, scope).also { g ->
            RememberedAccountKeeper(
                gate = g.state,
                store = remembered,
                photos = ApiRememberedPhotoSource(api, storage),
                branches = ApiRememberedBranchSource(api),
                storedRole = { accountId, branchId -> prefs.actingRole(accountId, branchId).first() },
                branchOf = { it.branchId ?: BuildInfo.pilotBranchId },
                scope = scope,
                sessionEnded = { authRepository.sessionEnded.value },
                roleChanges = prefs.actingRoleOf(g.state, BuildInfo.pilotBranchId),
            ).start()
        }
    }

    val services: AppServices by lazy {
        AppServices(
            api = api, auth = authRepository, gate = gate, prefs = prefs,
            pilotBranchId = BuildInfo.pilotBranchId,
            scope = scope, clock = System::currentTimeMillis, installationId = installationId, deskTickets = deskTickets,
            remembered = remembered,
            push = push.takeIf { pushEnabled }, pendingTap = pendingTap,
            external = AndroidExternalLinks(app), images = images, memberLists = memberLists, pdf = pdf, prep = prep, storage = storage,
            timingLog = if (BuildInfo.debug) { k, ms -> android.util.Log.i("omni-timing", "$k ${ms}ms") } else { _, _ -> },
        )
    }
}

/** Whose pictures the disk cache keeps: null with nobody signed in and for the empty id a fresh session has until the real one arrives, so the cache is neither read nor wiped then. */
internal fun imageOwner(status: SessionStatus?): String? =
    (status as? SessionStatus.Authenticated)?.userId?.takeIf { it.isNotEmpty() }
