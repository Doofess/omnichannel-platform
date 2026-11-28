package dev.omni.pilot.shell

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import dev.omni.pilot.account.AccountViewModel
import dev.omni.pilot.account.AppointmentColoursViewModel
import dev.omni.pilot.activity.ActivityCount
import dev.omni.pilot.activity.ActivityModel
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.model.Locale
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.detail.AppointmentDetailViewModel
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.appointments.detail.LocalExternalLinks
import dev.omni.pilot.appointments.detail.MoveMode
import dev.omni.pilot.appointments.detail.MoveViewModel
import dev.omni.pilot.appointments.member.MemberAppointmentsViewModel
import dev.omni.pilot.appointments.search.AppointmentSearchViewModel
import dev.omni.pilot.appointments.member.SelfBookingViewModel
import dev.omni.pilot.appointments.staff.BookArgs
import dev.omni.pilot.appointments.staff.BookingViewModel
import dev.omni.pilot.appointments.staff.StaffCalendarViewModel
import dev.omni.pilot.auth.AuthRepository
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.auth.InMemoryRememberedAccountStore
import dev.omni.pilot.auth.RememberedAccountStore
import dev.omni.pilot.branch.BranchModel
import dev.omni.pilot.branch.CardModel
import dev.omni.pilot.branch.TeamModel
import dev.omni.pilot.branch.edit.BranchInfoEditModel
import dev.omni.pilot.branch.edit.CardEditModel
import dev.omni.pilot.branch.edit.GalleryEditModel
import dev.omni.pilot.branch.edit.LocationEditModel
import dev.omni.pilot.branch.edit.VisibilityModel
import dev.omni.pilot.desk.DeskApprovalsModel
import dev.omni.pilot.gate.GateRoute
import dev.omni.pilot.gate.gateOptions
import dev.omni.pilot.gate.GateViewModel
import dev.omni.pilot.gate.rolesAt
import dev.omni.pilot.home.HomeViewModel
import dev.omni.pilot.inbox.InboxDetailViewModel
import dev.omni.pilot.inbox.NotificationTap
import dev.omni.pilot.media.LocalRemoteImages
import dev.omni.pilot.media.PdfFile
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.members.LinkPartnerViewModel
import dev.omni.pilot.members.MemberListCache
import dev.omni.pilot.members.MemberPageViewModel
import dev.omni.pilot.members.MembersViewModel
import dev.omni.pilot.members.PurchasesModel
import dev.omni.pilot.members.SeriesFormViewModel
import dev.omni.pilot.onboarding.AdmissionChecker
import dev.omni.pilot.onboarding.BranchChooserScreen
import dev.omni.pilot.onboarding.DeskSignInModel
import dev.omni.pilot.onboarding.DeskSignInScreen
import dev.omni.pilot.onboarding.DeskTicketStore
import dev.omni.pilot.account.MyPhotoModel
import dev.omni.pilot.onboarding.DetailsDraft
import dev.omni.pilot.onboarding.DetailsFormModel
import dev.omni.pilot.onboarding.DetailsFormScreen
import dev.omni.pilot.onboarding.DetailsUploads
import dev.omni.pilot.onboarding.PendingScreen
import dev.omni.pilot.onboarding.PendingViewModel
import dev.omni.pilot.onboarding.PhoneScreen
import dev.omni.pilot.onboarding.PhoneStep
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.onboarding.PhoneViewModel
import dev.omni.pilot.onboarding.SignInFinisher
import dev.omni.pilot.push.PushRegistrar
import dev.omni.pilot.push.RequestNotificationPermissionOnce
import dev.omni.pilot.requests.RequestDetailModel
import dev.omni.pilot.sales.MonthlyModel
import dev.omni.pilot.tours.TourBookArgs
import dev.omni.pilot.tours.TourBookViewModel
import dev.omni.pilot.tours.TourDetailViewModel
import dev.omni.pilot.sales.PriceListModel
import dev.omni.pilot.staff.StaffListModel
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.str
import dev.omni.pilot.upload.MediaPrep
import dev.omni.pilot.upload.MediaUploader
import dev.omni.pilot.upload.discardCapture
import dev.omni.pilot.upload.UploadBatch
import dev.omni.pilot.upload.storageClient
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.BottomFeedbackHost
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.theme.LocalOmniColors
import dev.omni.pilot.ui.theme.OmniTheme
import dev.omni.pilot.ui.theme.brandFor
import dev.omni.pilot.ui.theme.ThemePreference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

/** What the root composable needs, so a test can build it over fakes. [AppGraph] owns the real one. */
class AppServices(
    val api: ApiClient,
    val auth: AuthRepository,
    val gate: GateViewModel,
    val prefs: Prefs,
    val pilotBranchId: String,
    val scope: CoroutineScope,
    val clock: () -> Long,
    /** This installation's id (a UUID kept across sign-outs); the public sign-in routes carry it. */
    val installationId: suspend () -> String,
    /** The sealed open desk sign-in ticket, which survives a killed process. */
    val deskTickets: DeskTicketStore,
    /** The last account that signed in on this phone (L19, D455); the sign-in screen offers it again. */
    val remembered: RememberedAccountStore = InMemoryRememberedAccountStore(),
    /** Non-null only when push is on: the notification permission is then asked for after the first Home. */
    val push: PushRegistrar? = null,
    /** A tapped push notification, until the signed-in shell has opened it. */
    val pendingTap: MutableStateFlow<NotificationTap?> = MutableStateFlow(null),
    /** Opens a link in another app (WhatsApp); the default finds no app. */
    val external: ExternalLinks = ExternalLinks { false },
    /** Stored pictures, in memory only; emptied on sign-out. Null builds a loader on first use, so a test pays nothing. */
    images: RemoteImages? = null,
    /** The last opening rows of the Members list, in memory only (D470); emptied on sign-out and session end. */
    val memberLists: MemberListCache = MemberListCache(),
    /** Downloads PDF certificates to a temp file for the viewer. Null builds one on first use, over the system temp folder. */
    pdf: PdfFile? = null,
    /** Prepares pictures and PDFs for upload. Null builds one on first use, over the system temp folder (tests). */
    prep: MediaPrep? = null,
    /** The credential-free client for Storage uploads. Null builds the real one on first use. */
    storage: okhttp3.OkHttpClient? = null,
    /** Debug-only timing sink (key, ms); a release build passes none. */
    val timingLog: (String, Long) -> Unit = { _, _ -> },
) {
    val images: RemoteImages by lazy { images ?: RemoteImages(okhttp3.OkHttpClient()) }
    val pdf: PdfFile by lazy { pdf ?: PdfFile(okhttp3.OkHttpClient(), java.io.File(System.getProperty("java.io.tmpdir"), "pdf-view")) }
    val prep: MediaPrep by lazy {
        prep ?: MediaPrep(open = { null }, dir = java.io.File(System.getProperty("java.io.tmpdir"), "media-prep"))
    }
    val storage: okhttp3.OkHttpClient by lazy { storage ?: storageClient() }

    /** Shared by the phone and pending screens: only an admission answer carries the branch WhatsApp link. */
    private val checker by lazy { AdmissionChecker(api, IdempotentCall(), pilotBranchId, gate::refreshMe) }

    /**
     * The branch the person works in: the gate's while it is Home, the build branch otherwise. The build branch stays only for
     * reception sign-in ([desk]), the admission check, the details form and the fallbacks of the gate.
     */
    val branchId: String get() = gate.state.value.branchId ?: pilotBranchId

    /** Ends every sign-in in the app scope: import the session, check admission, then let the gate route. */
    val finisher: SignInFinisher by lazy { SignInFinisher(auth, checker, gate, scope) }

    fun desk() = DeskSignInModel(api, deskTickets, installationId, pilotBranchId, finisher, scope, Dispatchers.IO)
    /** [target] is the branch a code is asked for from the chooser (a signed-out row); the sign-in opens it when it is usable. */
    fun phone(desk: DeskSignInModel = desk(), target: String? = null) =
        PhoneViewModel(api, IdempotentCall(), clock, installationId, finisher, desk, scope, target)
    fun pending() = PendingViewModel(checker, clock, scope)
    /** The first-sign-in details form over the account just read; a save moves the gate on by reading `/me` again. [discardPick] drops a camera capture. */
    fun details(me: Me, draft: DetailsDraft? = null, discardPick: (android.net.Uri) -> Unit = {}) = DetailsFormModel(
        api, me, pilotBranchId,
        DetailsUploads(prep, UploadBatch(MediaUploader(api, storage, pilotBranchId)), discardPick),
        onDone = { gate.refreshMe() }, scope = scope, clock = clock, draft = draft,
    )
    fun account() = AccountViewModel(api, auth, prefs, gate, pilotBranchId, scope)

    /** A member's own photo in Settings (D467), over the same media steps as the details form. [discardPick] drops a camera capture. */
    fun myPhoto(memberId: String?, discardPick: (android.net.Uri) -> Unit = {}) = MyPhotoModel(
        api, branchId, memberId,
        DetailsUploads(prep, UploadBatch(MediaUploader(api, storage, branchId)), discardPick),
        scope,
    )
    fun appointmentColours() = AppointmentColoursViewModel(api, scope)
    fun acting(role: ActingRole, me: Me) = ActingContext(api, branchId, role, me)
    fun home(acting: ActingContext) = HomeViewModel(api, acting)
    fun memberAppointments(acting: ActingContext) = MemberAppointmentsViewModel(api, acting)
    fun selfBooking(acting: ActingContext) = SelfBookingViewModel(api, acting)
    fun staffCalendar(acting: ActingContext) = StaffCalendarViewModel(api, acting, prefs)
    fun appointmentSearch(acting: ActingContext) = AppointmentSearchViewModel(api, acting)
    fun booking(acting: ActingContext, args: BookArgs) = BookingViewModel(api, acting, args, scope)
    fun appointmentDetail(acting: ActingContext, id: String) = AppointmentDetailViewModel(api, acting, id, external, scope)
    fun tourBook(acting: ActingContext, args: TourBookArgs) = TourBookViewModel(api, acting, args, scope)
    fun tourDetail(acting: ActingContext, id: String) = TourDetailViewModel(api, acting, id, external, scope)
    fun move(acting: ActingContext, id: String) = MoveViewModel(api, acting, id)
    fun handoff(acting: ActingContext, id: String) = MoveViewModel(api, acting, id, MoveMode.Handoff)
    fun purchases(acting: ActingContext, memberId: String) = PurchasesModel(api, acting, memberId)
    fun members(acting: ActingContext) = MembersViewModel(api, acting, scope, timing = timingLog, lists = memberLists)
    fun memberPage(acting: ActingContext, id: String) = MemberPageViewModel(api, acting, scope, id)
    fun linkPartner(acting: ActingContext, id: String) = LinkPartnerViewModel(api, acting, scope, id)
    fun seriesForm(acting: ActingContext, memberId: String, seriesId: String?) = SeriesFormViewModel(api, acting, scope, memberId, seriesId)
    fun activityCount(role: ActingRole) = ActivityCount(api, branchId, role)
    fun activity(acting: ActingContext, count: ActivityCount) = ActivityModel(api, acting, count) { java.time.Instant.ofEpochMilli(clock()) }
    fun requestDetail(acting: ActingContext, id: String) = RequestDetailModel(api, acting, id)
    fun monthly(acting: ActingContext) = MonthlyModel(api, acting) { java.time.Instant.ofEpochMilli(clock()) }
    fun priceList(acting: ActingContext) = PriceListModel(api, acting)
    fun staffList(acting: ActingContext) = StaffListModel(api, acting)
    fun deskApprovals(acting: ActingContext) = DeskApprovalsModel(api, acting)
    fun branch() = BranchModel(api, branchId, clock, scope)
    fun team(acting: ActingContext) = TeamModel(api, acting, clock)
    fun card(acting: ActingContext, staffId: String) = CardModel(api, acting, staffId, clock)

    /** The card editor over [card], the model the card page shows: a save replaces what that page shows. [discardPick] drops a camera capture. */
    fun cardEdit(acting: ActingContext, staffId: String, card: CardModel, discardPick: (android.net.Uri) -> Unit = {}) =
        CardEditModel(api, acting, staffId, prep, UploadBatch(MediaUploader(api, storage, branchId)), card::replace, scope, discardPick)

    /** The branch information editor over [branch], the model the Branch tab shows: a save replaces what that page shows. [discardPick] drops a camera capture. */
    fun branchEdit(acting: ActingContext, branch: BranchModel, discardPick: (android.net.Uri) -> Unit = {}) =
        BranchInfoEditModel(
            api, acting, prep, UploadBatch(MediaUploader(api, storage, branchId)), branch::replace, scope,
            loadSaved = { mediaId, url -> images.bytes(mediaId, dev.omni.pilot.media.ImageVariant.Full, url) }, discardPick = discardPick,
        )

    /** The gallery editor over [branch], the model the Branch tab shows: a save replaces what that page shows. */
    fun galleryEdit(acting: ActingContext, branch: BranchModel, discardPick: (android.net.Uri) -> Unit = {}) =
        GalleryEditModel(api, acting, prep, UploadBatch(MediaUploader(api, storage, branchId)), branch::replace, scope, clock, discardPick)

    /** The map-pin editor over [branch], the model the Branch tab shows: a save or a remove replaces what that page shows. */
    fun locationEdit(acting: ActingContext, branch: BranchModel) = LocationEditModel(api, acting, branch::replace, scope)

    /** The visibility page over [card], the model the card page shows: each answer replaces what that page shows. */
    fun cardVisibility(acting: ActingContext, staffId: String, card: CardModel) = VisibilityModel(api, acting, staffId, card::replace, scope)
    fun inboxDetail(role: ActingRole, id: String, onRead: (String, String) -> Unit = { _, _ -> }) =
        InboxDetailViewModel(api, branchId, role, id, onRead)

    private val retained = mutableMapOf<String, Any>()

    /**
     * The screen model for [key], built once. The activity has no configChanges, so a rotation, a theme switch or a
     * locale change rebuilds the composition; a `remember`ed model would be lost with it, taking the phone step,
     * challenge id, resend countdown and idempotency key along. Held here (the app's lifetime) it survives.
     */
    @Suppress("UNCHECKED_CAST")
    @Synchronized
    fun <T : Any> retained(key: String, make: () -> T): T = retained.getOrPut(key, make) as T

    /** The back stack entries (owners) that hold each key taken with [hold]. */
    private val holders = mutableMapOf<String, MutableSet<Any>>()

    /**
     * [retained] for a back stack entry: [owner] is registered as a holder of [key] every time, so an entry whose key was
     * released by force (a role switch) and then asked again is a holder of the model it gets now.
     */
    @Synchronized
    fun <T : Any> hold(owner: Any, key: String, make: () -> T): T {
        holders.getOrPut(key) { mutableSetOf() }.add(owner)
        return retained(key, make)
    }

    /** [owner] was popped for good: each of [keys] goes with its last holder (and is closed if it is [AutoCloseable]). */
    @Synchronized
    fun releaseHeld(owner: Any, keys: Collection<String>) {
        val last = keys.filter { key ->
            val set = holders[key] ?: return@filter false
            set.remove(owner)
            if (set.isEmpty()) { holders.remove(key); true } else false
        }
        release(last)
    }

    /** Drops the models under [keys]: the back stack entry that owned them was popped for good. */
    @Synchronized
    fun release(keys: Collection<String>) {
        keys.forEach { holders.remove(it) }
        // A model that owns temp files (the card editor) is closed with its entry.
        keys.mapNotNull { retained.remove(it) }.forEach { (it as? AutoCloseable)?.close() }
    }

    // The branch the retained Home models were built for.
    private var modelsBranch: String? = null

    /**
     * Called as Home is composed, before any screen asks for a model: when the branch is another one than the models were built
     * for, [clearBranchState] runs first, so nothing of the branch before shows (Review Focus 4). The first branch is no change.
     */
    @Synchronized
    fun noteBranch(branchId: String) {
        val before = modelsBranch
        modelsBranch = branchId
        if (before != null && before != branchId) clearBranchState()
    }

    /**
     * Drops every retained Home model (`"Home"` and `"Home:*"`: the account, the screens, the Members rows) and the kept Members
     * lists: the person works in another branch now. Models are closed like [retainOnly] does.
     */
    @Synchronized
    fun clearBranchState() {
        val gone = retained.keys.filter { it == "Home" || it.startsWith("Home:") }
        gone.forEach { holders.remove(it) }
        gone.mapNotNull { retained.remove(it) }.forEach { (it as? AutoCloseable)?.close() }
        memberLists.clear()
    }

    /** The keys of the models held now. */
    @Synchronized
    fun retainedKeys(): Set<String> = retained.keys.toSet()

    /**
     * Drops every retained model but [keep] and the ones keyed under it (`"Home:inbox"` belongs to `"Home"`): the
     * person left those screens, so coming back starts fresh.
     */
    @Synchronized
    fun retainOnly(vararg keep: String) {
        val gone = retained.keys.filterNot { key -> keep.any { key == it || key.startsWith("$it:") } }
        gone.forEach { holders.remove(it) }
        gone.mapNotNull { retained.remove(it) }.forEach { (it as? AutoCloseable)?.close() }
    }
}

/** The details form's model under [key]. The typed text outlives the process (the model does not): it is the starting draft of a model made after process death. */
@Composable
internal fun rememberDetailsModel(me: Me, services: AppServices, key: String): DetailsFormModel {
    val app = LocalContext.current.applicationContext
    var typed by rememberSaveable(stateSaver = DetailsDraft.Optional) { mutableStateOf<DetailsDraft?>(null) }
    val model = services.retained(key) { services.details(me, typed) { discardCapture(app, it) } }
    LaunchedEffect(model) { model.state.collect { typed = model.draft() } }
    return model
}

/**
 * Theme and strings follow the account (or the device while signed out); the gate decides the screen. Nothing is
 * routed while the gate is still loading, so the sign-in screen never flashes on a cold start.
 */
@Composable
fun AppRoot(services: AppServices, deviceLanguage: String = LocalConfiguration.current.locales[0].language) {
    val gate by services.gate.state.collectAsState()
    val theme by services.prefs.themePreference.collectAsState(ThemePreference.system)
    val locale = localeFor(gate.me, deviceLanguage)

    OmniTheme(theme, locale.direction, brandFor(gate.me, services.pilotBranchId)) {
        CompositionLocalProvider(
            LocalStrings provides StringContext(locale.lang, locale.form),
            LocalRemoteImages provides services.images,
            LocalExternalLinks provides services.external,
        ) {
            Routed(services)
        }
    }
}

@Composable
private fun Routed(services: AppServices) {
    val gate by services.gate.state.collectAsState()
    val scope = rememberCoroutineScope()
    // The app scope, not this composition's: the session ending removes this very screen.
    val signOut: () -> Unit = { services.scope.launch { services.auth.signOut() } }

    // Models of screens the gate has left are dropped; nothing changes while it is still loading.
    SideEffect { if (!gate.loading) services.retainOnly(gate.route.name) }

    // A note raised before sign-out or a session end must not be drawn over the sign-in screens; one raised there shows.
    val home = gate.route == GateRoute.Home
    LaunchedEffect(home) { if (!home) Feedback.clear() }

    Box(Modifier.fillMaxSize()) {
        when {
            gate.loading -> Box(Modifier.fillMaxSize().background(LocalOmniColors.current.bg).testTag("splash"))
            else -> when (gate.route) {
                GateRoute.PhoneSignIn -> {
                    // Both are kept under the route's key (the desk model under "PhoneSignIn:desk"), so retainOnly keeps them.
                    val desk = services.retained("${gate.route.name}:desk") { services.desk() }
                    val phone = services.retained(gate.route.name) { services.phone(desk) }
                    val deskState by desk.state.collectAsState()
                    if (deskState.ticket != null) {
                        DeskSignInScreen(desk)
                    } else {
                        val sessionEnded by services.auth.sessionEnded.collectAsState()
                        val endReason by services.auth.endReason.collectAsState()
                        val branchSignedOut by services.auth.branchSignedOut.collectAsState()
                        val remembered by services.remembered.account.collectAsState()
                        PhoneScreen(
                            phone,
                            sessionEnded,
                            onNoticeSeen = services.auth::consumeSessionEnded,
                            accessOff = endReason == dev.omni.pilot.auth.SessionEndReason.AccessOff,
                            nowStaff = endReason == dev.omni.pilot.auth.SessionEndReason.NowStaff,
                            branchSignedOut = branchSignedOut,
                            remembered = remembered,
                            onForgetRemembered = services.remembered::forget,
                        )
                    }
                }
                GateRoute.Details -> {
                    val me = gate.me
                    if (me != null) {
                        DetailsFormScreen(rememberDetailsModel(me, services, gate.route.name), signOut)
                    }
                }
                GateRoute.Pending -> PendingScreen(services.retained(gate.route.name) { services.pending() }, signOut)
                GateRoute.Retry -> Screen(title = null) {
                    Banner(str(K.COMMON_NETWORK_ERROR), tone = BannerTone.Danger, modifier = Modifier.testTag("retry-banner"))
                    OmniButton(str(K.COMMON_RETRY), onClick = { scope.launch { services.gate.refreshMe() } }, modifier = Modifier.testTag("retry"))
                }
                // After a sign-in with several usable branches, and after the branch in use ended. No BackHandler: the system Back leaves the app.
                GateRoute.Chooser -> {
                    val me = gate.me
                    if (me != null) {
                        BranchChooserFlow(
                            me, services, phoneKey = "Chooser:phone", loading = false, failed = false,
                            onChoose = { id -> services.scope.launch { services.gate.choose(id) } },
                            onRetry = { services.scope.launch { services.gate.refreshMe() } },
                            onSignOut = signOut,
                        )
                    }
                }
                GateRoute.Home -> {
                    val me = gate.me
                    if (me != null) {
                        val branchId = gate.branchId ?: services.pilotBranchId
                        // Before any model is asked for: a switch of branch drops the models of the branch before.
                        services.noteBranch(branchId)
                        val account = services.retained(gate.route.name) { services.account() }
                        services.push?.let { push -> RequestNotificationPermissionOnce(services.prefs) { push.permissionChanged() } }
                        key(branchId) { Tabs(me, branchId, rolesAt(me, branchId), account, services) }
                    }
                }
            }
        }
        // The signed-in shell has its own host in its Scaffold; the sign-in routes show a note (a link nothing can open) here, clear of the system bars.
        if (!gate.loading && gate.route != GateRoute.Home) BottomFeedbackHost()
    }
}

/**
 * The chooser over the branches of [me], with the code step of a signed-out row: Send code asks for a code to the verified phone,
 * names the branch it is for (the sign-in opens it) and shows the code screen while that step is on; Back from it returns here.
 * [phoneKey] keeps the code model through a rotation; it is released for each new Send code, as a model carries one branch.
 */
@Composable
internal fun BranchChooserFlow(
    me: Me,
    services: AppServices,
    phoneKey: String,
    loading: Boolean,
    failed: Boolean,
    onChoose: (String) -> Unit,
    onRetry: () -> Unit,
    onSignOut: (() -> Unit)?,
) {
    val ctx = LocalStrings.current
    val locale = if (ctx.lang == Lang.he) Locale.he else Locale.en
    val scope = rememberCoroutineScope()
    var codeFor by rememberSaveable { mutableStateOf<String?>(null) }
    val phone = codeFor?.let { id -> services.retained(phoneKey) { services.phone(target = id) } }
    val phoneStep = phone?.state?.collectAsState()?.value?.step
    if (phone != null && phoneStep == PhoneStep.Code) {
        PhoneScreen(phone, sessionEnded = false, onNoticeSeen = {})
    } else {
        // The error of a code that could not be sent, as the phone screen words it; the number is the verified one, so its own field error is the same kind.
        val notice = phone?.state?.collectAsState()?.value?.let { st -> (st.error ?: st.phoneError)?.let { resolveError(it, ctx) } }
        BranchChooserScreen(
            notice = notice,
            options = gateOptions(me),
            loading = loading,
            failed = failed,
            onChoose = onChoose,
            onSendCode = { id ->
                val number = me.verified_phone_e164
                if (number != null) {
                    services.release(listOf(phoneKey))
                    codeFor = id
                    val model = services.retained(phoneKey) { services.phone(target = id) }
                    scope.launch { model.send(number, locale) }
                }
            },
            onRetry = onRetry,
            onSignOut = onSignOut,
        )
    }
}
