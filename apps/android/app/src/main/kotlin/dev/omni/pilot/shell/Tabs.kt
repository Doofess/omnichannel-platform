package dev.omni.pilot.shell

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavController
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState
import dev.omni.pilot.account.SettingsBranch
import dev.omni.pilot.account.roleKey
import dev.omni.pilot.account.SettingsScreen
import dev.omni.pilot.account.AccountViewModel
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.markNotificationRead
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.detail.AppointmentDetailScreen
import dev.omni.pilot.appointments.detail.MoveScreen
import dev.omni.pilot.appointments.member.MemberAppointmentsScreen
import dev.omni.pilot.appointments.member.SelfBookingScreen
import dev.omni.pilot.appointments.staff.BookArgs
import dev.omni.pilot.appointments.staff.BookingScreen
import dev.omni.pilot.appointments.staff.StaffCalendarScreen
import dev.omni.pilot.appointments.detail.openOrNote
import dev.omni.pilot.branch.BranchEditActions
import dev.omni.pilot.branch.BranchState
import dev.omni.pilot.branch.isHttps
import dev.omni.pilot.branch.BranchTabScreen
import dev.omni.pilot.branch.StaffCardScreen
import dev.omni.pilot.branch.branchEditOffered
import dev.omni.pilot.branch.edit.BranchInfoEditScreen
import dev.omni.pilot.branch.edit.CardEditModel
import dev.omni.pilot.branch.edit.CardEditScreen
import dev.omni.pilot.branch.edit.CardViewer
import dev.omni.pilot.branch.edit.CertificateAddScreen
import dev.omni.pilot.branch.edit.GalleryEditScreen
import dev.omni.pilot.branch.edit.LocationEditScreen
import dev.omni.pilot.branch.edit.PinMap
import dev.omni.pilot.branch.edit.VisibilityModel
import dev.omni.pilot.branch.edit.VisibilityScreen
import dev.omni.pilot.branch.edit.cardButtons
import dev.omni.pilot.branch.edit.cardViewer
import dev.omni.pilot.branch.edit.mapsAvailable
import dev.omni.pilot.branch.edit.mayUploadCardFiles
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.desk.DeskApprovalsScreen
import dev.omni.pilot.gate.gateOptions
import dev.omni.pilot.gate.resolveActingRole
import dev.omni.pilot.gate.showsSwitchRow
import dev.omni.pilot.home.HomeScreen
import dev.omni.pilot.home.displayNameFor
import dev.omni.pilot.home.greetingNameFor
import dev.omni.pilot.activity.ActivityModel
import dev.omni.pilot.activity.ActivityScreen
import dev.omni.pilot.activity.ActivityTabIcon
import dev.omni.pilot.inbox.InboxDetailScreen
import dev.omni.pilot.inbox.TapBranch
import dev.omni.pilot.inbox.routeTap
import dev.omni.pilot.inbox.tapBranchAction
import dev.omni.pilot.members.LinkPartnerScreen
import dev.omni.pilot.onboarding.branchNameFor
import dev.omni.pilot.members.MemberPageScreen
import dev.omni.pilot.members.MembersScreen
import dev.omni.pilot.members.PurchaseHistoryScreen
import dev.omni.pilot.members.SeriesFormScreen
import dev.omni.pilot.requests.RequestChanges
import dev.omni.pilot.requests.RequestScreen
import dev.omni.pilot.sales.SalesScreen
import dev.omni.pilot.staff.StaffScreen
import dev.omni.pilot.staff.isStaff
import dev.omni.pilot.staff.mayHandoff
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.tours.TourBookArgs
import dev.omni.pilot.tours.TourBookScreen
import dev.omni.pilot.tours.TourDetailScreen
import dev.omni.pilot.ui.FeedbackHost
import dev.omni.pilot.ui.LeaveGuard
import dev.omni.pilot.ui.LocalBottomInset
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.TodayCalendarIcon
import dev.omni.pilot.ui.rememberTodayDay
import dev.omni.pilot.ui.glass.GlassNavigationBar
import dev.omni.pilot.ui.glass.LocalHazeState
import dev.omni.pilot.ui.theme.LocalOmniColors
import dev.omni.pilot.upload.discardCapture
import java.time.LocalDate
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/** The bottom bar (S26, D528): Branch and Settings are not on it, they open from the side menu. Home first, Activity last. */
val barTabs: List<Tab> = listOf(Tab.Home, Tab.Appointments, Tab.Activity)

enum class Tab(val key: String, val titleKey: String) {
    Home("home", K.TABS_HOME),
    Appointments("appointments", K.TABS_APPOINTMENTS),
    Branch("branch", K.TABS_BRANCH),
    Activity("activity", K.TABS_ACTIVITY),
    Settings("settings", K.TABS_SETTINGS),
}

/**
 * The tab's own icon vector (D437). The Appointments tab does not draw it in the bar or on the calendar title: both show
 * `TodayCalendarIcon`, the same page with today's date. It is still used for that tab by the `PlaceholderScreen` branch.
 */
private fun Tab.icon(): ImageVector = when (this) {
    Tab.Home -> AppIcons.House
    Tab.Appointments -> AppIcons.CalendarBlank
    Tab.Branch -> AppIcons.MapPin
    Tab.Activity -> AppIcons.Bell
    Tab.Settings -> AppIcons.GearSix
}

private const val INBOX_DETAIL = "inbox/{id}"

// A credit request opened from Activity (a row or a push) or from a notice there (D327, S34). It belongs to the tab it was opened from.
const val REQUEST_DETAIL = "request/{id}"

// The Sales section, opened from a Home card (D328). It belongs to the Home tab.
const val SALES = "sales"

// The Staff section, opened from a Home card (plan 36). It belongs to the Home tab.
const val STAFF = "staff"

// The desk-approval list, opened from a Home card (P2). It belongs to the Home tab.
const val DESK = "desk"

// The Branch tab's page: one staff member's card, opened from the team list.
const val BRANCH_CARD = "branch/card/{staffId}"

// The card editor, a full screen over the card page (D277). Its model edits the card page's own CardModel.
const val BRANCH_CARD_EDIT = "branch/card/{staffId}/edit"

// Adding a certificate, a full screen over the card editor (D277). It renders over the editor's own retained model.
const val BRANCH_CARD_CERTIFICATE = "branch/card/{staffId}/certificate"

// A manager hides or shows a card, its pictures or a certificate, a full screen over the card page (plan 37b ruling 11).
const val BRANCH_CARD_VISIBILITY = "branch/card/{staffId}/visibility"

// The branch information editor is a full screen over the Branch tab; the gallery editor and the map-pin editor open over it (plan 37b rulings 13, 14 and 16; D413).
const val BRANCH_EDIT = "branch/edit"
const val BRANCH_GALLERY = "branch/gallery"
const val BRANCH_LOCATION = "branch/location"

// The Appointments tab's pages. All belong to the tab (their route starts with `appointments`).
const val APPOINTMENTS = "appointments"
const val APPOINTMENT = "appointments/{id}"
const val BOOK = "appointments/book?day={day}&start={start}&provider={provider}&member={member}&type={type}"
const val BOOK_SELF = "appointments/book-self"
const val TOUR_NEW = "appointments/tours/new?day={day}&giver={giver}"
const val TOUR = "appointments/tours/{id}"
const val MOVE = "appointments/{id}/move"
const val HANDOFF = "appointments/{id}/handoff"
const val MEMBERS = "appointments/members"
const val MEMBER = "appointments/member/{id}"
const val PURCHASES = "appointments/member/{id}/purchases"
const val LINK = "appointments/link/{memberId}"
const val STANDING = "appointments/standing/{memberId}?series={series}"

/**
 * The models of one back stack entry. The entry's store is cleared when the entry is popped for good, not when its tab
 * is only saved by a switch, so the models are released exactly then.
 */
private class EntryModels(private val services: AppServices) : ViewModel() {
    private val keys = mutableSetOf<String>()

    fun <T : Any> hold(key: String, make: () -> T): T {
        synchronized(keys) { keys += key }
        return services.hold(this, key, make)
    }

    override fun onCleared() {
        services.releaseHeld(this, synchronized(keys) { keys.toList() })
    }
}

/**
 * The screen model for [key] (which names this entry), kept across a rotation and released with the entry. It is
 * `remember`ed so a recomposition during the exit animation cannot build a new one after the release.
 */
@Composable
private fun <T : Any> NavBackStackEntry.retainedModel(services: AppServices, key: String, make: () -> T): T {
    val owner = viewModel<EntryModels>(this, factory = viewModelFactory { initializer { EntryModels(services) } })
    return remember(key) { owner.hold(key, make) }
}

/**
 * The card editor's model for [editEntry] (the back stack entry of the editor page): the card page under it owns the
 * CardModel and the editor saves into that very model. Held by [editEntry], so the add-certificate page above the editor
 * gets the same model, and it is built on demand when only the page on top is composed (after the app was recreated).
 */
@Composable
private fun cardEditor(
    services: AppServices,
    nav: NavHostController,
    role: ActingRole,
    acting: ActingContext,
    id: String,
    editEntry: NavBackStackEntry,
): CardEditModel {
    val cardEntry = remember(editEntry) { runCatching { nav.getBackStackEntry(BRANCH_CARD) }.getOrDefault(editEntry) }
    val card = cardEntry.retainedModel(services, "Home:card:${role.wire}:${cardEntry.id}") { services.card(acting, id) }
    val app = androidx.compose.ui.platform.LocalContext.current.applicationContext
    return editEntry.retainedModel(services, "Home:cardEdit:${role.wire}:${editEntry.id}") {
        services.cardEdit(acting, id, card) { discardCapture(app, it) }
    }
}

/**
 * The visibility page's model for [entry]: it applies into the card page's own CardModel (shown at once), and reads the card
 * itself, so a rebuilt route after the process died has everything it needs.
 */
@Composable
private fun cardVisibility(
    services: AppServices,
    nav: NavHostController,
    role: ActingRole,
    acting: ActingContext,
    id: String,
    entry: NavBackStackEntry,
): VisibilityModel {
    val cardEntry = remember(entry) { runCatching { nav.getBackStackEntry(BRANCH_CARD) }.getOrDefault(entry) }
    val card = cardEntry.retainedModel(services, "Home:card:${role.wire}:${cardEntry.id}") { services.card(acting, id) }
    return entry.retainedModel(services, "Home:cardVisibility:${role.wire}:${entry.id}") { services.cardVisibility(acting, id, card) }
}

/** The names of the models that the role-dependent entries of the Appointments and Branch tabs hold (see [retainedModel]). */
private val STACK_MODELS = listOf("activity", "activityCount", "appointmentDetail", "members", "memberPage", "purchases", "seriesForm", "linkPartner", "booking", "move", "handoff", "staff", "team", "card", "cardEdit", "cardVisibility", "branchEdit", "galleryEdit", "locationEdit")

/** The keys among [keys] that the Appointments and Branch tabs' entries built while [old] was the acting role. */
private fun stackKeysOf(keys: Set<String>, old: ActingRole): List<String> = keys.filter { key ->
    STACK_MODELS.any { key.startsWith("Home:$it:${old.wire}:") || key == "Home:$it:${old.wire}" } ||
        (old == ActingRole.member && key.startsWith("Home:selfBooking:"))
}

/**
 * Whether the last change of the top page was a return to the page right under it (a Back, a finished form) or the
 * opening of another one (a page pushed, a tab switched). The controller reports every change with the entry now on top
 * and the one under it; it is a return when the entry now on top is the one that was under the previous top.
 */
internal class LastMove {
    private var top: String? = null
    private var under: String? = null
    var returned = false
        private set

    fun topIs(id: String?, under: String?) {
        if (id == null || id == top) return
        returned = id == this.under
        top = id
        this.under = under
    }
}

/**
 * Goes back one page, but only from an entry that has settled. A second Back (or tap) during the exit transition would
 * find the entry below already on top and pop that one too, landing two pages back (on Home from the booking form).
 */
fun NavController.popResumed(): Boolean {
    val top = currentBackStackEntry ?: return false
    return top.lifecycle.currentState == Lifecycle.State.RESUMED && popBackStack()
}

/**
 * Leaves [entry] once its work is finished (a booking, move, hand-off, link or series saved). The write ends whenever the
 * server answers, so unlike a Back press this must not wait for the entry to be RESUMED: with the activity paused but
 * still drawing (a system sheet over it) the entry is only STARTED, and the effect that calls this runs once. It pops only
 * while [entry] is the top one, which also keeps it from popping the entry below during the exit transition.
 */
fun NavController.popEntry(entry: NavBackStackEntry): Boolean = currentBackStackEntry?.id == entry.id && popBackStack()

/**
 * Removes [route] from the back stack whatever its lifecycle state (an entry still STARTED during its enter transition
 * must go too), but only while it is still there, so a repeat call or a late callback pops nothing else.
 */
fun NavController.popLost(route: String): Boolean =
    runCatching { getBackStackEntry(route) }.isSuccess && popBackStack(route, inclusive = true)

/** Back to the root of [tab], under the same rule as [popResumed]. */
private fun NavController.popToRoot(tab: Tab): Boolean {
    val top = currentBackStackEntry ?: return false
    return top.lifecycle.currentState == Lifecycle.State.RESUMED && popBackStack(tab.key, inclusive = false)
}

private fun NavController.openTab(tab: Tab) = navigate(tab.key) {
    popUpTo(graph.findStartDestination().id) { saveState = true }
    launchSingleTop = true
    restoreState = true
}

/**
 * Whether the page on top is already [route] for [id]. A second tap can land while the page is still opening; pushing it
 * again would leave two pages for one item, and Back would seem to do nothing. Not `launchSingleTop`: see [openMember].
 */
private fun NavController.onTop(route: String, id: String): Boolean {
    val top = currentBackStackEntry
    return top?.destination?.route == route && top.arguments?.getString("id") == id
}

/** Opens one credit request on top of the screen it was opened from (D414); a second call for the one on top does nothing. */
fun NavController.openRequest(id: String) {
    if (onTop(REQUEST_DETAIL, id)) return
    navigate("request/${android.net.Uri.encode(id)}")
}

/** Opens the Sales section on top of Home; a second tap while it is open does not push another. */
fun NavController.openSales() = navigate(SALES) { launchSingleTop = true }

/** Opens the Staff section on top of Home; a second tap while it is open does not push another. */
fun NavController.openStaff() = navigate(STAFF) { launchSingleTop = true }

/** Opens the desk-approval list on top of Home; a second tap while it is open does not push another. */
fun NavController.openDesk() = navigate(DESK) { launchSingleTop = true }

/** Opens one tour on top of the screen it was opened from (D414); a second call for the one on top does nothing. */
fun NavController.openTour(id: String) {
    if (onTop(TOUR, id)) return
    navigate("appointments/tours/${android.net.Uri.encode(id)}")
}

/**
 * Opens New tour on top of the screen it was opened from (the day and giver are optional). A second call while the form
 * is on top does nothing.
 */
fun NavController.newTour(day: LocalDate? = null, giver: String? = null) {
    if (currentBackStackEntry?.destination?.route == TOUR_NEW) return
    navigate(tourNewRoute(day, giver))
}

/**
 * Opens the booking form on top of Home (S22, D530); Back returns to Home. A second call while the form is on top does nothing.
 * The form's type list carries Tour for a role that books tours, so the receptionist's tour is one pick away.
 */
fun NavController.newAppointment() {
    if (currentBackStackEntry?.destination?.route == BOOK) return
    navigate(bookRoute(null, null, null))
}

/** Opens a member's self-booking on top of Home (S22, D530); a second call while it is on top does nothing. */
fun NavController.bookSelf() {
    if (currentBackStackEntry?.destination?.route == BOOK_SELF) return
    navigate(BOOK_SELF)
}

/**
 * Whether the booking form [entry] on top was opened from Home's own page, by its New appointment or Book with card (S22,
 * D530). A form opened from any other page (the calendar, a member page) goes back to that page when it is saved.
 */
private fun NavController.openedFromHome(entry: NavBackStackEntry): Boolean =
    currentBackStackEntry?.id == entry.id && previousBackStackEntry?.destination?.route == Tab.Home.key

/**
 * Leaves the booking form [entry] opened from Home's own page for the saved appointment [id], in the Appointments tab:
 * Back then goes to the calendar and on to Home (D414). The pages left open in the tab are popped, so the calendar is
 * right under the appointment. A second call for the same entry does nothing.
 */
private fun NavController.showBooked(entry: NavBackStackEntry, id: String) {
    if (!popEntry(entry)) return
    openTab(Tab.Appointments)
    popBackStack(Tab.Appointments.key, inclusive = false)
    navigate("appointments/${android.net.Uri.encode(id)}")
}

/** The New tour page for [day] (today when null) and, when a manager came from one, that [giver]. */
fun tourNewRoute(day: LocalDate?, giver: String?): String =
    buildString {
        append("appointments/tours/new?")
        if (day != null) append("day=").append(day).append('&')
        if (giver != null) append("giver=").append(android.net.Uri.encode(giver))
    }.trimEnd('&', '?')

/**
 * Opens one appointment on top of the screen it was opened from (D414): Back returns to that screen. A second call for
 * the one on top does nothing.
 */
fun NavController.openAppointment(id: String) {
    if (onTop(APPOINTMENT, id)) return
    navigate("appointments/${android.net.Uri.encode(id)}")
}

/**
 * Opens one member's page on top of the screen it was opened from (D414). A second call for the page already on top
 * (a double tap) does nothing. It is not `launchSingleTop`: for another member that reuses the top entry, and with it the
 * retained page model keyed by the entry id, so the new member would show the old member's page.
 */
fun NavController.openMember(id: String) = pushMember(id)

/**
 * Pushes one member's page on top of the stack. A second call for the page already on top (a double tap on the partner
 * link) does nothing.
 */
fun NavController.pushMember(id: String) {
    if (onTop(MEMBER, id)) return
    navigate("appointments/member/${android.net.Uri.encode(id)}")
}

/** Opens the members list; a second tap while it is open does not push another. */
fun NavController.openMembers() = navigate(MEMBERS) { launchSingleTop = true }

/** The booking page with [memberId] already chosen. */
fun bookForMember(memberId: String): String = "appointments/book?member=${android.net.Uri.encode(memberId)}"

/** The tab whose stack is on show: the one whose root is in the back stack, or Home (the start) when none is. */
private fun NavController.shownTab(): Tab =
    Tab.entries.firstOrNull { it != Tab.Home && runCatching { getBackStackEntry(it.key) }.isSuccess } ?: Tab.Home

/** The Appointments tab: a member's calendar and self-booking, or the staff calendar. */
@Composable
fun AppointmentsTab(role: ActingRole, me: Me, services: AppServices, nav: NavController) {
    if (!role.isStaff()) {
        val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
        val vm = services.retained("Home:memberAppointments:${role.wire}") { services.memberAppointments(acting) }
        val search = services.retained("Home:search:${role.wire}") { services.appointmentSearch(acting) }
        MemberAppointmentsScreen(
            vm, services.prefs,
            onOpen = { id -> nav.navigate("appointments/${android.net.Uri.encode(id)}") },
            onBookSelf = { nav.navigate(BOOK_SELF) },
            search = search,
        )
    } else {
        val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
        val vm = services.retained("Home:staffCalendar:${role.wire}") { services.staffCalendar(acting) }
        val search = services.retained("Home:search:${role.wire}") { services.appointmentSearch(acting) }
        StaffCalendarScreen(
            vm,
            onOpen = { id -> nav.navigate("appointments/${android.net.Uri.encode(id)}") },
            onBook = { day, start, provider -> nav.navigate(bookRoute(day, start, provider)) },
            onOpenTour = { id -> nav.navigate("appointments/tours/${android.net.Uri.encode(id)}") },
            onBookTour = { day, giver -> nav.navigate(tourNewRoute(day, giver)) },
            search = search,
        )
    }
}

/**
 * The booking page for [day] with [provider] and, when one is chosen, its [start] (an ISO instant) and the [type] to start
 * on. Each part may be absent: the form opens with only what is known.
 */
fun bookRoute(day: LocalDate?, start: String?, provider: String?, type: String? = null): String {
    val parts = buildList {
        if (day != null) add("day=$day")
        if (start != null) add("start=" + android.net.Uri.encode(start))
        if (provider != null) add("provider=" + android.net.Uri.encode(provider))
        if (type != null) add("type=" + android.net.Uri.encode(type))
    }
    return "appointments/book" + if (parts.isEmpty()) "" else "?" + parts.joinToString("&")
}

/**
 * Replaces the form [entry] with the page at [route] (the booking form and the new-tour form hand over to each other):
 * the form being left is popped with it, so Back leaves in one step. A second call for the same entry does nothing.
 */
fun NavController.swapForm(entry: NavBackStackEntry, route: String) {
    if (currentBackStackEntry?.id != entry.id) return
    navigate(route) { popUpTo(entry.destination.id) { inclusive = true } }
}

/** How often the Activity count is read again while the app is on show. */
private const val ACTIVITY_COUNT_POLL_MS = 60_000L

/** The Activity model of [role], kept per acting role (D380): a role switch starts from the All chip and reads again. */
@Composable
private fun activityModel(services: AppServices, me: Me, role: ActingRole): ActivityModel {
    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
    val count = services.retained("Home:activityCount:${role.wire}") { services.activityCount(role) }
    return services.retained("Home:activity:${role.wire}") { services.activity(acting, count) }
}

// The chooser opened from Settings: it belongs to the Settings tab (its root is `settings`).
const val SETTINGS_BRANCHES = "settings/branches"

/** The signed-in shell for [branchId]: five tabs, each keeping its own state while another is shown. [roles] are the ones held there. */
@Composable
fun Tabs(me: Me, branchId: String, roles: List<ActingRole>, account: AccountViewModel, services: AppServices, modifier: Modifier = Modifier) {
    val nav = rememberNavController()
    val entry by nav.currentBackStackEntryAsState()
    // The stack is always [home, (one other tab root)?, pages...] (openTab pops up to Home), so the tab on show is the one
    // whose root is in it, whatever the route of the page on top: a page belongs to the screen it was opened from (D414).
    val current = remember(entry) { if (entry == null) null else nav.shownTab().key }
    val storedRole by account.role.collectAsState(null)
    val role = resolveActingRole(roles, storedRole)
    val tap by services.pendingTap.collectAsState()
    // A tapped push notification opens its item in the Activity tab, or, for an appointment, the appointment (after the
    // notification is marked read); a request opens in Activity too. One the account cannot read shows inbox.gone.
    val graphReady = entry != null
    // One scope for the shell's own follow-up work (a tap, the calendar's day after a booking): a route that leaves must
    // not cancel what it started.
    val shellScope = rememberCoroutineScope()
    // A new acting role drops the pages above every tab's root: a booking or move page built for the old role must
    // not come back under the new one (a member must never see a move form, D104), and a page opened from a notice or
    // from Home can be one. The first role is not a change; the
    // flow's first value is the stored role itself, so the default shown before DataStore answers does not count either.
    val currentRoles by rememberUpdatedState(roles)
    LaunchedEffect(account) {
        var previous: ActingRole? = null
        account.role.map { resolveActingRole(currentRoles, it) }.distinctUntilChanged().collect { next ->
            val old = previous
            if (old != null && next != old) {
                // The saved stack of every tab (a notice in Inbox, or Home itself, can carry appointment pages) and, should
                // such a page be on show (an appointment, or a Branch card page, which reads as the old role too), the
                // pages above the root of the tab on show.
                val shownBefore = nav.shownTab()
                for (tab in Tab.entries) nav.clearBackStack(tab.key)
                // Clearing Home's saved pages while another tab is on show takes the whole back stack, Home's root with it
                // (clearBackStack restores them and pops through Home). Rebuild the usual shape: Home, the tab on show above it.
                if (nav.currentDestination == null) {
                    nav.navigate(Tab.Home.key)
                    if (shownBefore != Tab.Home) nav.openTab(shownBefore)
                } else if (shownBefore != Tab.Home) {
                    // Nothing was saved for Home, but clearBackStack still took the marker `openTab` leaves for Home when
                    // it leaves it, and without that marker the Home tab's `navigate` cannot pop the tab on show (Home
                    // looked stuck on Settings). Rebuild Home, the tab on show above it, which leaves the marker again.
                    nav.popBackStack(Tab.Home.key, inclusive = false)
                    nav.openTab(shownBefore)
                }
                val route = nav.currentDestination?.route
                if (route?.startsWith("appointments") == true || route?.startsWith("branch/") == true) {
                    nav.popBackStack(nav.shownTab().key, inclusive = false)
                }
                // The cleared entries never clear their own stores (their tab is not on show), so release their models now,
                // not when the tab is next shown.
                services.release(stackKeysOf(services.retainedKeys(), old))
            }
            previous = next
        }
    }
    LaunchedEffect(tap, role, graphReady, me) {
        val t = tap ?: return@LaunchedEffect
        if (!graphReady || role == null) return@LaunchedEffect
        // A push for another branch this phone can use: switch first and leave the tap pending, so the shell built for that
        // branch takes it (once: it then names the branch on show). A branch it cannot use (signed out, greyed, not listed)
        // opens here, so there is no switch to loop on.
        val action = tapBranchAction(t, branchId, gateOptions(me))
        if (action is TapBranch.SwitchTo) {
            services.scope.launch { services.gate.choose(action.branchId) }
            return@LaunchedEffect
        }
        if (!services.pendingTap.compareAndSet(t, null)) return@LaunchedEffect
        // Its own scope: the tap is already taken, so a change of role or tap must not cancel it half way. On the main
        // thread: the read returns on whatever thread resumed it, and navigation must not run there.
        shellScope.launch(Dispatchers.Main.immediate) {
            routeTap(
                t,
                markRead = { id -> services.api.markNotificationRead(branchId, role, id, Mutation(newIdempotencyKey())) },
                openAppointment = { id -> nav.openAppointment(id) },
                openRequest = { id ->
                    // A request lives in Activity (S34): its page opens above that tab's list, so Back lands on the list.
                    nav.openTab(Tab.Activity)
                    nav.openRequest(id)
                },
                openTour = { id -> nav.openTour(id) },
                openInbox = { id ->
                    nav.openTab(Tab.Activity)
                    nav.navigate("inbox/${android.net.Uri.encode(id)}")
                },
            )
        }
    }
    // The Activity tab's count, for the acting role (D380): read when the shell starts, whenever the app comes to the front,
    // every 60 s while it is on show, and after an open or a decision (the Activity model asks for those). The app has no
    // foreground-push event to hook (the messaging service only posts the system notification), so the poll covers a push.
    val activityCount = role?.let { r -> services.retained("Home:activityCount:${r.wire}") { services.activityCount(r) } }
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(activityCount, lifecycle) {
        if (activityCount == null) return@LaunchedEffect
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) {
                activityCount.refresh()
                delay(ACTIVITY_COUNT_POLL_MS)
            }
        }
    }
    // A decision made on the request page, with Activity not shown, changes the count too: read it again at once.
    LaunchedEffect(activityCount) {
        if (activityCount == null) return@LaunchedEffect
        RequestChanges.events.collect { activityCount.refresh() }
    }
    val unread = activityCount?.count?.collectAsState()?.value ?: 0
    // The side menu (S35): Back closes it first; Branch and Settings open from it like a bar tab (D283).
    val drawer = rememberDrawerState(DrawerValue.Closed)
    val menuOpen = drawer.currentValue != DrawerValue.Closed || drawer.targetValue != DrawerValue.Closed
    // Composed only while the menu is open, so it is the newest Back handler and runs before the NavHost's and any page's.
    if (menuOpen) BackHandler { shellScope.launch { drawer.close() } }
    val openMenu: () -> Unit = { shellScope.launch { drawer.open() } }
    // Customer service (a member's row only): the branch's https WhatsApp link; no row while it is missing or unread.
    // Each open reads the branch again, so a changed number reaches the row; a failed read keeps the copy held (BranchModel.read).
    var serviceUrl: String? = null
    if (role == ActingRole.member) {
        val branchModel = services.retained("Home:branch") { services.branch() }
        LaunchedEffect(menuOpen) { if (menuOpen) branchModel.load() }
        val branchState = branchModel.state.collectAsState().value
        serviceUrl = (branchState as? BranchState.Ready)?.info?.phones?.customer_service?.whatsapp_url?.takeIf(::isHttps)
    }
    val chooseFromMenu: (Tab) -> Unit = { tab ->
        shellScope.launch { drawer.close() }
        if (current != tab.key) nav.openTab(tab) else if (!LeaveGuard.active) nav.popToRoot(tab)
    }
    val c = LocalOmniColors.current
    val haze = rememberHazeState()
    CompositionLocalProvider(LocalHazeState provides haze) {
    ModalNavigationDrawer(
        drawerContent = {
            // Always composed (the drawer measures its anchors from it); hidden from a screen reader while it is shut.
            SideMenuSheet(
                open = menuOpen,
                name = displayNameFor(me, branchId, role),
                roleLine = if (role != null && roles.any { it.isStaff() }) str(roleKey(role)) else null,
                photo = { MenuPhoto(me, branchId, role, services, active = menuOpen) },
                onBranch = { chooseFromMenu(Tab.Branch) },
                onSettings = { chooseFromMenu(Tab.Settings) },
                customerServiceUrl = serviceUrl,
                onCustomerService = { u -> shellScope.launch { drawer.close() }; services.external.openOrNote(u) },
                onClose = { shellScope.launch { drawer.close() } },
            )
        },
        // Gestures only while the menu is open: a tap on the dimmed page or a drag closes it, and no edge swipe opens it.
        gesturesEnabled = menuOpen,
        drawerState = drawer,
    ) {
    Scaffold(
        modifier = modifier.testTag("tabs-root"),
        containerColor = c.bg,
        snackbarHost = { FeedbackHost() },
        bottomBar = {
            GlassNavigationBar {
                for (tab in barTabs) {
                    NavigationBarItem(
                        selected = current == tab.key,
                        onClick = {
                            // D283: another tab keeps its stack; the tab already shown goes back to its root.
                            if (current != tab.key) nav.openTab(tab) else if (!LeaveGuard.active) nav.popToRoot(tab)
                        },
                        icon = {
                            when (tab) {
                                Tab.Appointments -> TodayCalendarIcon(rememberTodayDay())
                                Tab.Activity -> ActivityTabIcon(unread)
                                else -> Icon(tab.icon(), contentDescription = null)
                            }
                        },
                        label = { Text(str(tab.titleKey)) },
                        modifier = Modifier.heightIn(min = 48.dp).testTag("tab-${tab.key}"),
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = c.onAccent,
                            selectedTextColor = c.text,
                            unselectedIconColor = c.muted,
                            unselectedTextColor = c.muted,
                            indicatorColor = c.accent,
                        ),
                    )
                }
            }
        },
    ) { padding ->
        // The content runs under the glass bar so it blurs; screens pad their scrolling content by the bar's height.
        CompositionLocalProvider(LocalBottomInset provides padding.calculateBottomPadding()) {
        NavHost(
            nav, startDestination = Tab.Home.key, modifier = Modifier.hazeSource(haze).padding(top = padding.calculateTopPadding()),
            // Back by key or swipe uses the same cross-fade as every other page change, not the library's shrink to 70%.
            predictivePopEnterTransition = { fadeIn(animationSpec = tween(700)) },
            predictivePopExitTransition = { fadeOut(animationSpec = tween(700)) },
        ) {
            for (tab in Tab.entries) {
                composable(tab.key) {
                    CompositionLocalProvider(LocalOpenMenu provides openMenu) {
                    when {
                        tab == Tab.Settings -> {
                            // Colours belong to the account, not to a role: one model, kept across a role switch.
                            val colours = services.retained("Home:colours") { services.appointmentColours() }
                            // A member's own photo (shown while the acting role is member) and, for staff, the own card in the card editor.
                            val memberId = me.branches.firstOrNull { it.branch_id == branchId }?.member_id
                            val app = androidx.compose.ui.platform.LocalContext.current.applicationContext
                            val photo = memberId?.let { id -> services.retained("Home:myPhoto:$id") { services.myPhoto(id) { discardCapture(app, it) } } }
                            val options = gateOptions(me)
                            val lang = LocalStrings.current.lang
                            SettingsScreen(
                                account, colours, me, roles, branchId,
                                photo = photo,
                                onOpenCard = { staffId -> nav.navigate("branch/card/${android.net.Uri.encode(staffId)}/edit") },
                                branch = if (showsSwitchRow(options)) {
                                    SettingsBranch(
                                        name = options.firstOrNull { it.branchId == branchId }?.let { branchNameFor(it, lang) },
                                        onSwitch = { nav.navigate(SETTINGS_BRANCHES) { launchSingleTop = true } },
                                    )
                                } else {
                                    null
                                },
                            )
                        }
                        tab == Tab.Home && role != null -> {
                            val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                            val vm = services.retained("Home:home:${role.wire}") { services.home(acting) }
                            HomeScreen(vm, onOpen = { id -> nav.openAppointment(id) }, onSales = { nav.openSales() }, onStaff = { nav.openStaff() }, onDesk = { nav.openDesk() }, onNewAppointment = { nav.newAppointment() }, onBookSelf = { nav.bookSelf() }, onMembers = { nav.openMembers() }, name = greetingNameFor(me, branchId, role), now = { java.time.Instant.ofEpochMilli(services.clock()) })
                        }
                        tab == Tab.Activity && role != null -> {
                            val vm = activityModel(services, me, role)
                            ActivityScreen(
                                vm,
                                onOpenNotice = { id -> nav.navigate("inbox/${android.net.Uri.encode(id)}") },
                                onOpenRequest = { id -> nav.openRequest(id) },
                                scope = services.scope,
                                now = { java.time.Instant.ofEpochMilli(services.clock()) },
                            )
                        }
                        tab == Tab.Appointments && role != null -> AppointmentsTab(role, me, services, nav)
                        tab == Tab.Branch && role != null -> {
                            val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                            val branch = services.retained("Home:branch") { services.branch() }
                            val team = services.retained("Home:team:${role.wire}") { services.team(acting) }
                            BranchTabScreen(
                                branch, team,
                                lang = LocalStrings.current.lang,
                                today = JerusalemTime.today(java.time.Instant.ofEpochMilli(services.clock())),
                                images = services.images,
                                links = services.external,
                                onOpenCard = { staffId -> nav.navigate("branch/card/${android.net.Uri.encode(staffId)}") },
                                edit = if (branchEditOffered(acting)) {
                                    BranchEditActions(info = { nav.navigate(BRANCH_EDIT) })
                                } else {
                                    null
                                },
                            )
                        }
                        else -> PlaceholderScreen(tab.titleKey, icon = tab.icon())
                    }
                    }
                }
            }
            // The chooser over the branches the person is listed at, opened from the Branch row of Settings. Back keeps the branch.
            composable(SETTINGS_BRANCHES) {
                var attempt by remember { mutableIntStateOf(0) }
                var loading by remember { mutableStateOf(true) }
                var failed by remember { mutableStateOf(false) }
                // The account is read each time the page opens (and on Try again): its answer drives loading and failure.
                LaunchedEffect(attempt) {
                    loading = true
                    failed = false
                    failed = !services.gate.refreshMe()
                    loading = false
                }
                BranchChooserFlow(
                    me, services, phoneKey = "Home:chooserPhone", loading = loading, failed = failed,
                    onChoose = { id ->
                        if (id == branchId) nav.popResumed() else services.scope.launch { services.gate.choose(id) }
                    },
                    onRetry = { attempt++ },
                    onSignOut = null,
                )
            }
            // Detail and move belong to the Appointments tab.
            composable(APPOINTMENT, arguments = listOf(navArgument("id") { type = NavType.StringType })) { backStack ->
                val id = backStack.arguments?.getString("id")
                if (role != null && id != null) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    val vm = backStack.retainedModel(services, "Home:appointmentDetail:${role.wire}:$id") { services.appointmentDetail(acting, id) }
                    AppointmentDetailScreen(
                        vm,
                        onMove = { moveId -> nav.navigate("appointments/${android.net.Uri.encode(moveId)}/move") },
                        onOpenMember = { memberId -> nav.openMember(memberId) },
                        onHandoff = { handId -> nav.navigate("appointments/${android.net.Uri.encode(handId)}/handoff") },
                    )
                }
            }
            composable(
                TOUR_NEW,
                arguments = listOf("day", "giver").map { name ->
                    navArgument(name) { type = NavType.StringType; nullable = true; defaultValue = null }
                },
            ) { backStack ->
                if (role != null && role.isStaff()) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    val given = backStack.arguments
                    val args = TourBookArgs(
                        day = given?.getString("day")?.let { runCatching { LocalDate.parse(it) }.getOrNull() },
                        giver = given?.getString("giver"),
                    )
                    // One model per visit (keyed by the back stack entry): it survives a rotation but never carries an old booking.
                    val vm = backStack.retainedModel(services, "Home:tourBook:${role.wire}:${backStack.id}") { services.tourBook(acting, args) }
                    var swapped by remember(backStack.id) { mutableStateOf(false) }
                    TourBookScreen(vm, onType = { typeId, day ->
                        // Another type is the booking form: it takes this one's place (one Back leaves), on the same day.
                        if (!swapped) {
                            swapped = true
                            nav.swapForm(backStack, bookRoute(day, null, null, typeId))
                        }
                    }, onDone = { tour ->
                        // The booked tour opens in place of the form, in the Appointments tab: from Home, Back then goes to
                        // the calendar and on to Home (D414). The tab comes back with the pages left open in it (D283);
                        // they are popped, so the calendar is right under the tour and their models close with them.
                        val inAppointments = nav.shownTab() == Tab.Appointments
                        if (nav.popEntry(backStack)) {
                            if (!inAppointments) {
                                nav.openTab(Tab.Appointments)
                                nav.popBackStack(Tab.Appointments.key, inclusive = false)
                            }
                            nav.navigate("appointments/tours/${android.net.Uri.encode(tour.id)}")
                        }
                    })
                }
            }
            composable(TOUR, arguments = listOf(navArgument("id") { type = NavType.StringType })) { backStack ->
                val id = backStack.arguments?.getString("id")
                if (role != null && role.isStaff() && id != null) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    val vm = backStack.retainedModel(services, "Home:tourDetail:${role.wire}:$id") { services.tourDetail(acting, id) }
                    TourDetailScreen(vm)
                }
            }
            composable(MEMBERS) { backStack ->
                // The list is staff-only: it renders nothing under the member role. One model per role.
                if (role != null && role.isStaff()) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    val vm = backStack.retainedModel(services, "Home:members:${role.wire}") { services.members(acting) }
                    MembersScreen(vm, role, onOpen = { m -> nav.openMember(m.id) })
                }
            }
            composable(MEMBER, arguments = listOf(navArgument("id") { type = NavType.StringType })) { backStack ->
                val id = backStack.arguments?.getString("id")
                if (role != null && role.isStaff() && id != null) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    // One model per visit (keyed by the back stack entry): it survives a rotation but never carries an old page.
                    val vm = backStack.retainedModel(services, "Home:memberPage:${role.wire}:${backStack.id}") { services.memberPage(acting, id) }
                    MemberPageScreen(
                        vm,
                        onOpenAppointment = { apptId -> nav.navigate("appointments/${android.net.Uri.encode(apptId)}") },
                        onOpenMember = { memberId -> nav.pushMember(memberId) },
                        onBook = { nav.navigate(bookForMember(id)) },
                        onLink = { nav.navigate("appointments/link/${android.net.Uri.encode(id)}") },
                        onPurchases = { nav.navigate("appointments/member/${android.net.Uri.encode(id)}/purchases") },
                        onStanding = { seriesId ->
                            val base = "appointments/standing/${android.net.Uri.encode(id)}"
                            nav.navigate(if (seriesId == null) base else "$base?series=${android.net.Uri.encode(seriesId)}")
                        },
                    )
                }
            }
            composable(PURCHASES, arguments = listOf(navArgument("id") { type = NavType.StringType })) { backStack ->
                val id = backStack.arguments?.getString("id")
                // Gated by the permission, which the model reads: a role without history.read_counts sees an empty screen.
                if (role != null && role.isStaff() && id != null) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    val vm = backStack.retainedModel(services, "Home:purchases:${role.wire}:${backStack.id}") { services.purchases(acting, id) }
                    PurchaseHistoryScreen(vm)
                }
            }
            composable(
                STANDING,
                arguments = listOf(
                    navArgument("memberId") { type = NavType.StringType },
                    navArgument("series") { type = NavType.StringType; nullable = true; defaultValue = null },
                ),
            ) { backStack ->
                val id = backStack.arguments?.getString("memberId")
                val seriesId = backStack.arguments?.getString("series")
                // Staff-only: it renders nothing under the member role.
                if (role != null && role.isStaff() && id != null) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    // One model per visit (keyed by the back stack entry): it never carries an old row, reason or key.
                    val vm = backStack.retainedModel(services, "Home:seriesForm:${role.wire}:${backStack.id}") { services.seriesForm(acting, id, seriesId) }
                    SeriesFormScreen(vm, onDone = { nav.popEntry(backStack) })
                }
            }
            composable(LINK, arguments = listOf(navArgument("memberId") { type = NavType.StringType })) { backStack ->
                val id = backStack.arguments?.getString("memberId")
                // Staff-only: it renders nothing under the member role.
                if (role != null && role.isStaff() && id != null) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    // One model per visit (keyed by the back stack entry): it never carries an old pick or key.
                    val vm = backStack.retainedModel(services, "Home:linkPartner:${role.wire}:${backStack.id}") { services.linkPartner(acting, id) }
                    LinkPartnerScreen(vm, onDone = { nav.popEntry(backStack) })
                }
            }
            composable(
                BOOK,
                arguments = listOf("day", "start", "provider", "member", "type").map { name ->
                    navArgument(name) { type = NavType.StringType; nullable = true; defaultValue = null }
                },
            ) { backStack ->
                if (role != null && role.isStaff()) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    val calendar = services.retained("Home:staffCalendar:${role.wire}") { services.staffCalendar(acting) }
                    val given = backStack.arguments
                    val args = BookArgs(
                        day = given?.getString("day")?.let { runCatching { LocalDate.parse(it) }.getOrNull() },
                        start = given?.getString("start"),
                        provider = given?.getString("provider"),
                        member = given?.getString("member"),
                        type = given?.getString("type"),
                    )
                    // One model per visit (keyed by the back stack entry): it survives a rotation but never carries an old booking.
                    val vm = backStack.retainedModel(services, "Home:booking:${role.wire}:${backStack.id}") { services.booking(acting, args) }
                    var swapped by remember(backStack.id) { mutableStateOf(false) }
                    BookingScreen(vm, onDone = { day ->
                        // Back to the calendar, on the day just booked.
                        nav.popEntry(backStack)
                        shellScope.launch { calendar.select(day) }
                    }, onBooked = { appt ->
                        // From Home's card, the saved appointment opens in Appointments (D414); from any other page (the
                        // calendar, a member page), Back to it. The calendar shows that day.
                        val day = JerusalemTime.localDate(appt.starts_at)
                        if (nav.openedFromHome(backStack)) nav.showBooked(backStack, appt.id) else nav.popEntry(backStack)
                        shellScope.launch { calendar.select(day) }
                    }, onTour = { day ->
                        // Tour is another form: it takes this one's place (one Back leaves), on the same day.
                        if (!swapped) {
                            swapped = true
                            nav.swapForm(backStack, tourNewRoute(day, null))
                        }
                    })
                }
            }
            composable(BRANCH_CARD, arguments = listOf(navArgument("staffId") { type = NavType.StringType })) { backStack ->
                val id = backStack.arguments?.getString("staffId")
                if (role != null && id != null) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    // One model per visit (keyed by the back stack entry), per role: a card read as one role is never shown as another.
                    val vm = backStack.retainedModel(services, "Home:card:${role.wire}:${backStack.id}") { services.card(acting, id) }
                    val context = androidx.compose.ui.platform.LocalContext.current
                    StaffCardScreen(
                        vm,
                        lang = LocalStrings.current.lang,
                        images = services.images,
                        pdf = services.pdf,
                        links = services.external,
                        clipboard = { text ->
                            val manager = context.getSystemService(android.content.Context.CLIPBOARD_SERVICE) as? android.content.ClipboardManager
                            manager?.setPrimaryClip(android.content.ClipData.newPlainText("", text))
                        },
                        // The owner and a manager (cards.manage) edit (`cardButtons`); Manage goes to a manager on someone else's card.
                        onEdit = if (cardButtons(acting, id).edit) {
                            { nav.navigate("branch/card/${android.net.Uri.encode(id)}/edit") }
                        } else {
                            null
                        },
                        onManage = if (cardButtons(acting, id).manage && cardViewer(acting, id) == CardViewer.Manager) {
                            { nav.navigate("branch/card/${android.net.Uri.encode(id)}/visibility") }
                        } else {
                            null
                        },
                    )
                }
            }
            composable(BRANCH_CARD_EDIT, arguments = listOf(navArgument("staffId") { type = NavType.StringType })) { backStack ->
                val id = backStack.arguments?.getString("staffId")
                if (role != null && role.isStaff() && id != null) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    if (cardViewer(acting, id) != CardViewer.Other) {
                        val vm = cardEditor(services, nav, role, acting, id, backStack)
                        CardEditScreen(
                            vm,
                            services.images,
                            onDone = { nav.popEntry(backStack) },
                            onAddCertificate = { nav.navigate("branch/card/${android.net.Uri.encode(id)}/certificate") },
                        )
                    }
                }
            }
            composable(BRANCH_EDIT) { backStack ->
                if (role != null && role.isStaff()) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    if (branchEditOffered(acting)) {
                        val branch = services.retained("Home:branch") { services.branch() }
                        val app = androidx.compose.ui.platform.LocalContext.current.applicationContext
                        val vm = backStack.retainedModel(services, "Home:branchEdit:${role.wire}:${backStack.id}") {
                            services.branchEdit(acting, branch) { discardCapture(app, it) }
                        }
                        // The gallery and location editors open over this screen and save into the Branch tab's model; this editor
                        // adopts what they saved, so its next Save is not a stale version and the typed text stays (D413).
                        val saved by branch.saved.collectAsState()
                        LaunchedEffect(vm, saved) { saved?.let(vm::adopt) }
                        BranchInfoEditScreen(
                            vm,
                            services.images,
                            onDone = { nav.popEntry(backStack) },
                            onOpenGallery = { nav.navigate(BRANCH_GALLERY) },
                            onOpenLocation = { nav.navigate(BRANCH_LOCATION) },
                        )
                    }
                }
            }
            composable(BRANCH_GALLERY) { backStack ->
                if (role != null && role.isStaff()) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    if (branchEditOffered(acting)) {
                        val branch = services.retained("Home:branch") { services.branch() }
                        val app = androidx.compose.ui.platform.LocalContext.current.applicationContext
                        val vm = backStack.retainedModel(services, "Home:galleryEdit:${role.wire}:${backStack.id}") {
                            services.galleryEdit(acting, branch) { discardCapture(app, it) }
                        }
                        GalleryEditScreen(vm, services.images, onDone = { nav.popEntry(backStack) })
                    }
                }
            }
            composable(BRANCH_LOCATION) { backStack ->
                if (role != null && role.isStaff()) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    if (branchEditOffered(acting)) {
                        val branch = services.retained("Home:branch") { services.branch() }
                        // After the app was recreated this builds the model again; the screen reads the branch itself.
                        val vm = backStack.retainedModel(services, "Home:locationEdit:${role.wire}:${backStack.id}") {
                            services.locationEdit(acting, branch)
                        }
                        val context = androidx.compose.ui.platform.LocalContext.current
                        val mapAvailable = remember { mapsAvailable(context) }
                        LocationEditScreen(
                            vm,
                            links = services.external,
                            mapAvailable = mapAvailable,
                            map = { pin, onMove -> PinMap(pin, onMove) },
                            onDone = { nav.popEntry(backStack) },
                        )
                    }
                }
            }
            composable(BRANCH_CARD_CERTIFICATE, arguments = listOf(navArgument("staffId") { type = NavType.StringType })) { backStack ->
                val id = backStack.arguments?.getString("staffId")
                if (role != null && role.isStaff() && id != null) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    // The page adds into the editor underneath it: the same retained model, never a second one. After the app
                    // was recreated the editor entry under this page is not composed, so nothing holds its model: it is built
                    // here, held by that entry (it is released and closed when that entry is popped, not with this page), so
                    // the camera or file result that comes back reaches a page that can take it. Without that entry (it was
                    // popped) there is nothing to add to, and nothing is built.
                    val editEntry = remember(backStack) { runCatching { nav.getBackStackEntry(BRANCH_CARD_EDIT) }.getOrNull() }
                    if (editEntry != null && mayUploadCardFiles(role, acting.staff, owner = cardViewer(acting, id) == CardViewer.Owner) && cardViewer(acting, id) != CardViewer.Other) {
                        val vm = cardEditor(services, nav, role, acting, id, editEntry)
                        CertificateAddScreen(vm, onDone = { nav.popEntry(backStack) }, onBack = { nav.popResumed() })
                    }
                }
            }
            composable(BRANCH_CARD_VISIBILITY, arguments = listOf(navArgument("staffId") { type = NavType.StringType })) { backStack ->
                val id = backStack.arguments?.getString("staffId")
                if (role != null && role.isStaff() && id != null) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    // Only a manager (cards.manage) on someone else's card: the owner edits, and nobody else hides anything.
                    if (cardViewer(acting, id) == CardViewer.Manager) {
                        val vm = cardVisibility(services, nav, role, acting, id, backStack)
                        VisibilityScreen(vm, onDone = { nav.popEntry(backStack) })
                    }
                }
            }
            composable(BOOK_SELF) { backStack ->
                // One model per visit (keyed by the back stack entry): it survives a rotation but never carries an old booking.
                val acting = services.retained("Home:acting:${ActingRole.member.wire}") { services.acting(ActingRole.member, me) }
                val vm = backStack.retainedModel(services, "Home:selfBooking:${backStack.id}") { services.selfBooking(acting) }
                SelfBookingScreen(vm, onDone = { nav.popEntry(backStack) }, onBooked = { appt ->
                    // From Home's card, the saved appointment opens in Appointments (D414); from the calendar, Back to it.
                    if (nav.openedFromHome(backStack)) nav.showBooked(backStack, appt.id) else nav.popEntry(backStack)
                })
            }
            composable(MOVE, arguments = listOf(navArgument("id") { type = NavType.StringType })) { backStack ->
                val id = backStack.arguments?.getString("id")
                // Members never move an appointment (D104), so the page never shows under the member role.
                if (role != null && role.isStaff() && id != null) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    // One model per visit (keyed by the back stack entry): it never carries an old reason or time.
                    val vm = backStack.retainedModel(services, "Home:move:${role.wire}:${backStack.id}") { services.move(acting, id) }
                    MoveScreen(vm, onDone = { nav.popEntry(backStack) })
                }
            }
            composable(HANDOFF, arguments = listOf(navArgument("id") { type = NavType.StringType })) { backStack ->
                val id = backStack.arguments?.getString("id")
                // Only a trainer or a role that manages workouts hands a session on (mayHandoff, the same gate as the button).
                if (role != null && id != null) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    if (mayHandoff(role, acting.staff)) {
                        // One model per visit (keyed by the back stack entry), like the move page.
                        val vm = backStack.retainedModel(services, "Home:handoff:${role.wire}:${backStack.id}") { services.handoff(acting, id) }
                        MoveScreen(vm, onDone = { nav.popEntry(backStack) })
                    }
                }
            }
            composable(REQUEST_DETAIL, arguments = listOf(navArgument("id") { type = NavType.StringType })) { backStack ->
                val id = backStack.arguments?.getString("id")
                // Staff-only: a member holds no request power, so the page shows nothing (and reads nothing) under that role.
                if (role != null && role.isStaff() && id != null) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    // One model per visit (keyed by the back stack entry): it never carries an old row.
                    val vm = backStack.retainedModel(services, "Home:requestDetail:${role.wire}:${backStack.id}") { services.requestDetail(acting, id) }
                    RequestScreen(vm, services.scope, now = { java.time.Instant.ofEpochMilli(services.clock()) })
                }
            }
            composable(SALES) { backStack ->
                if (role != null) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    // The gate is the permission, not the role. One model per visit (keyed by the back stack entry).
                    if (acting.sales.sees) {
                        val vm = backStack.retainedModel(services, "Home:monthly:${role.wire}:${backStack.id}") { services.monthly(acting) }
                        val prices = backStack.retainedModel(services, "Home:prices:${role.wire}:${backStack.id}") { services.priceList(acting) }
                        SalesScreen(vm, prices, acting.sales, services.scope)
                    }
                }
            }
            composable(STAFF) { backStack ->
                if (role != null) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    // The gate is the permission, not the role; the screen pops itself when the acting role loses it. One model per visit.
                    val vm = backStack.retainedModel(services, "Home:staff:${role.wire}:${backStack.id}") { services.staffList(acting) }
                    StaffScreen(vm, services.scope, allowed = acting.staff.staffAdmin, onLost = { nav.popLost(STAFF) })
                }
            }
            composable(DESK) { backStack ->
                if (role != null) {
                    val acting = services.retained("Home:acting:${role.wire}") { services.acting(role, me) }
                    // The gate is the permission, not the role; the screen pops itself when the acting role loses it. One model per visit.
                    val vm = backStack.retainedModel(services, "Home:desk:${role.wire}:${backStack.id}") { services.deskApprovals(acting) }
                    DeskApprovalsScreen(vm, allowed = acting.staff.deskVerify, onLost = { nav.popLost(DESK) })
                }
            }
            composable(INBOX_DETAIL, arguments = listOf(navArgument("id") { type = NavType.StringType })) { backStack ->
                val id = backStack.arguments?.getString("id")
                if (role != null && id != null) {
                    // The server words the notice in the reader's language when it is read, so a notice read earlier in
                    // another language is read again. The list learns at once that this one was marked read.
                    val list = activityModel(services, me, role)
                    val count = services.retained("Home:activityCount:${role.wire}") { services.activityCount(role) }
                    val lang = LocalStrings.current.lang.name
                    val vm = backStack.retainedModel(services, "Home:inboxDetail:${role.wire}:$id:$lang") {
                        services.inboxDetail(role, id, onRead = { read, at ->
                            // The row shows read at once, and the tab's count drops with it.
                            list.markRead(read, at)
                            services.scope.launch { count.refresh() }
                        })
                    }
                    InboxDetailScreen(vm, onOpenAppointment = { appt -> nav.openAppointment(appt) },
                        onOpenHome = { nav.openTab(Tab.Home) },
                        onOpenMember = { m -> nav.openMember(m) },
                        onOpenRequest = { r -> nav.openRequest(r) },
                        onOpenTour = { t -> nav.openTour(t) },
                    )
                }
            }
        }
        // While pages change, the top entry is not RESUMED and a Back does not reach the NavHost. After a return to the
        // page below (its exit transition still runs) a Back would pop that page as well, so it does nothing. After a
        // page or a tab was opened (its enter transition still runs) a Back leaves it, as it does once it has settled.
        val top by (entry?.lifecycle?.currentStateFlow ?: MutableStateFlow(Lifecycle.State.RESUMED)).collectAsState()
        val lastMove = remember { LastMove() }
        DisposableEffect(nav) {
            val listener = NavController.OnDestinationChangedListener { c, _, _ ->
                lastMove.topIs(c.currentBackStackEntry?.id, under = c.previousBackStackEntry?.id)
            }
            nav.addOnDestinationChangedListener(listener)
            onDispose { nav.removeOnDestinationChangedListener(listener) }
        }
        BackHandler(enabled = top != Lifecycle.State.RESUMED && nav.previousBackStackEntry != null) {
            if (!lastMove.returned) nav.popBackStack()
        }
        }
    }
    }
    }
}
