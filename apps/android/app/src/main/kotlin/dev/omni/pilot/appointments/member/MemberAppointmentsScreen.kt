package dev.omni.pilot.appointments.member

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import dev.omni.pilot.appointments.search.AppointmentSearchPage
import dev.omni.pilot.appointments.search.AppointmentSearchViewModel
import androidx.compose.ui.Modifier
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import dev.omni.pilot.appointments.detail.LocalExternalLinks
import dev.omni.pilot.appointments.detail.openOrNote
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.AppointmentRow
import dev.omni.pilot.appointments.CalendarView
import dev.omni.pilot.appointments.WeekStrip
import dev.omni.pilot.appointments.defaultView
import dev.omni.pilot.calendar.CalendarTopBar
import dev.omni.pilot.calendar.DayTimeline
import dev.omni.pilot.calendar.PeriodPager
import dev.omni.pilot.calendar.carryInto
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.calendar.MonthGrid
import dev.omni.pilot.calendar.WeekGrid
import dev.omni.pilot.calendar.dateText
import dev.omni.pilot.calendar.todayIsAway
import dev.omni.pilot.calendar.groupByDay
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.shell.Prefs
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.LocalBottomInset
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.WhatsAppButton
import dev.omni.pilot.ui.Segmented
import dev.omni.pilot.ui.contentBottomPadding
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/** What the device remembers about the view, or that it has not answered yet (so the default never flashes). */
private sealed interface Stored {
    data object Loading : Stored
    data class Value(val view: CalendarView?) : Stored
}

private val ROLE = ActingRole.member

/**
 * The member's Appointments tab: workouts left and the way to book, the four views (D239: Day, Week and Month show only
 * the member's own appointments, never free time), and the list in upcoming and history. Starts on the list until the
 * member picks another view; the choice is remembered on this device.
 */
@Composable
fun MemberAppointmentsScreen(
    vm: MemberAppointmentsViewModel,
    prefs: Prefs,
    onOpen: (String) -> Unit,
    onBookSelf: () -> Unit,
    modifier: Modifier = Modifier,
    /** The member's own appointment search (S31, D538): without it the pill has no search button. */
    search: AppointmentSearchViewModel? = null,
) {
    val state by vm.state.collectAsState()
    val c = LocalOmniColors.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(vm) { vm.refresh() }
    LaunchedEffect(vm) { vm.watch() }

    val stored by remember(prefs) { prefs.calendarView(ROLE).map<CalendarView?, Stored> { Stored.Value(it) } }
        .collectAsState(Stored.Loading)
    // Opening a day from the week or month shows the day without changing the remembered view.
    var drilled by rememberSaveable { mutableStateOf<CalendarView?>(null) }
    val remembered = (stored as? Stored.Value)?.view ?: defaultView(ROLE)
    val view = drilled ?: remembered
    var selectedIso by rememberSaveable { mutableStateOf(JerusalemTime.today().toString()) }
    val selected = LocalDate.parse(selectedIso)
    val select = { d: LocalDate -> selectedIso = d.toString() }
    val drill = { d: LocalDate -> select(d); drilled = CalendarView.day }
    // D535: the view on show once the stored view has loaded; Back returns straight to it while another view shows, through
    // the view menu's own path so the remembered view becomes the one returned to.
    var firstView by rememberSaveable { mutableStateOf<CalendarView?>(null) }
    val loaded = stored is Stored.Value
    val viewNow by rememberUpdatedState(view)
    LaunchedEffect(loaded) { if (loaded && firstView == null) firstView = viewNow }
    // Only once the page has settled: while pages change, Back belongs to the change (shell/Tabs.kt).
    val settled by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    BackHandler(enabled = settled == Lifecycle.State.RESUMED && firstView != null && view != firstView) {
        firstView?.let { first ->
            drilled = null
            if (remembered != first) scope.launch { prefs.setCalendarView(ROLE, first) }
        }
    }

    // S31: the search page over the screen; its Back is composed after the one above, so it takes Back first and leaves the view as it was.
    var searching by rememberSaveable { mutableStateOf(false) }
    BackHandler(enabled = searching && search != null) {
        searching = false
        search?.clear()
    }

    val underBar = LocalBottomInset.current > 0.dp
    val insets = if (underBar) WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal) else WindowInsets.safeDrawing
    Box(modifier.fillMaxSize().background(c.bg).windowInsetsPadding(insets).testTag("member-appointments")) {
        // S31: while the search page is over it, a screen reader sees the page only; the calendar stays composed, so its view,
        // day and scroll are as they were when the search closes.
        Box(Modifier.fillMaxSize().then(if (searching) Modifier.clearAndSetSemantics {} else Modifier)) {
            Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                val today = JerusalemTime.today()
                val away = todayIsAway(view, selected, today)
                CalendarTopBar(
                    view = view,
                    selected = selected,
                    onView = { v ->
                        drilled = null
                        scope.launch { prefs.setCalendarView(ROLE, v) }
                    },
                    onToday = if (away) ({ select(today) }) else null,
                    onSearch = if (search != null) ({ searching = true }) else null,
                    modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp),
                )
                MemberTop(state, onBookSelf, Modifier.padding(horizontal = 16.dp))
                if (stored is Stored.Value) {
                    // The list keeps the page's margins; the Day, Week and Month grids fill the width and end at the bar (D533).
                    val body = Modifier.weight(1f).padding(horizontal = 16.dp).padding(bottom = contentBottomPadding(8.dp))
                    val grid = Modifier.weight(1f).padding(bottom = contentBottomPadding(0.dp))
                    when (view) {
                        CalendarView.day -> DayBody(vm, state, selected, select, onOpen, grid)
                        CalendarView.week -> WeekBody(vm, state, selected, select, drill, onOpen, grid)
                        CalendarView.month -> MonthBody(vm, state, selected, select, drill, grid)
                        CalendarView.list -> ListBody(vm, state, onOpen, body)
                    }
                }
            }
        }
        if (searching && search != null) {
            AppointmentSearchPage(search, ROLE, onOpen = onOpen, onOpenTour = {}, onClose = {
                searching = false
                search.clear()
            })
        }
    }
}

@Composable
private fun MemberTop(state: MemberAppointmentsState, onBookSelf: () -> Unit, modifier: Modifier = Modifier) {
    val member = state.member ?: return
    val links = LocalExternalLinks.current
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        member.credit?.let { MutedText(str(K.APPOINTMENTS_WORKOUTS_LEFT, "n" to it.available), Modifier.testTag("workouts-left")) }
        val trainer = member.bookingTrainerName()
        if (!member.bookable) {
            Banner(str(K.APPOINTMENTS_REJOIN), modifier = Modifier.testTag("rejoin"))
        } else if (trainer != null) {
            OmniButton(str(K.APPOINTMENTS_BOOK_WITH, "trainer" to trainer), onClick = onBookSelf, modifier = Modifier.testTag("book-self"))
        } else {
            MutedText(str(K.APPOINTMENTS_NO_TRAINER), Modifier.testTag("no-trainer"))
            state.branchWhatsapp?.let { url ->
                WhatsAppButton(
                    str(K.APPOINTMENTS_MESSAGE_BRANCH),
                    onClick = { links.openOrNote(url) },
                    modifier = Modifier.testTag("message-branch"),
                )
            }
        }
    }
}

@Composable
private fun RangeError(state: MemberAppointmentsState) {
    val ctx = LocalStrings.current
    state.rangeError?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.padding(horizontal = 16.dp).testTag("calendar-error")) }
}

@Composable
private fun DayBody(
    vm: MemberAppointmentsViewModel,
    state: MemberAppointmentsState,
    selected: LocalDate,
    select: (LocalDate) -> Unit,
    onOpen: (String) -> Unit,
    modifier: Modifier,
) {
    val week = JerusalemTime.weekOf(selected)
    LaunchedEffect(week.first()) { vm.range(week.first(), week.last()) }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        PeriodPager(
            period = week.first(), unit = ChronoUnit.WEEKS, vertical = false,
            prevLabel = str(K.APPOINTMENTS_PREV_WEEK), nextLabel = str(K.APPOINTMENTS_NEXT_WEEK),
            onShow = { start -> select(carryInto(selected, start, ChronoUnit.WEEKS)) },
            testTag = "strip-pager",
            // The strip of day cards keeps the page margins; only the timeline under it runs edge to edge (D533).
            modifier = Modifier.padding(horizontal = 16.dp),
        ) { start -> WeekStrip(JerusalemTime.weekOf(start), selected, onSelect = select) }
        RangeError(state)
        PeriodPager(
            period = selected, unit = ChronoUnit.DAYS, vertical = false,
            prevLabel = str(K.CALENDAR_PREV_DAY), nextLabel = str(K.CALENDAR_NEXT_DAY),
            onShow = select,
            testTag = "day-pager", modifier = Modifier.weight(1f),
        ) { day ->
            DayTimeline(
                day = day,
                appts = state.range,
                free = emptyList(),
                onAppointment = onOpen,
                onFree = null,
                modifier = Modifier.fillMaxSize(),
                viewer = ROLE,
            )
        }
    }
}

@Composable
private fun WeekBody(
    vm: MemberAppointmentsViewModel,
    state: MemberAppointmentsState,
    selected: LocalDate,
    select: (LocalDate) -> Unit,
    drill: (LocalDate) -> Unit,
    onOpen: (String) -> Unit,
    modifier: Modifier,
) {
    val week = JerusalemTime.weekOf(selected)
    LaunchedEffect(week.first()) { vm.range(week.first(), week.last()) }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        RangeError(state)
        PeriodPager(
            period = week.first(), unit = ChronoUnit.WEEKS, vertical = false,
            prevLabel = str(K.APPOINTMENTS_PREV_WEEK), nextLabel = str(K.APPOINTMENTS_NEXT_WEEK),
            onShow = { start -> select(carryInto(selected, start, ChronoUnit.WEEKS)) },
            testTag = "week-pager", modifier = Modifier.weight(1f),
        ) { start -> WeekGrid(JerusalemTime.weekOf(start), state.range, onDay = drill, onAppointment = onOpen, modifier = Modifier.fillMaxSize(), viewer = ROLE) }
    }
}

@Composable
private fun MonthBody(
    vm: MemberAppointmentsViewModel,
    state: MemberAppointmentsState,
    selected: LocalDate,
    select: (LocalDate) -> Unit,
    drill: (LocalDate) -> Unit,
    modifier: Modifier,
) {
    val first = selected.withDayOfMonth(1)
    val last = first.plusMonths(1).minusDays(1)
    // Only the month's own days are asked for, so the neighbouring days in the grid show no count.
    LaunchedEffect(first) { vm.range(first, last) }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        RangeError(state)
        PeriodPager(
            period = first, unit = ChronoUnit.MONTHS, vertical = true,
            prevLabel = str(K.CALENDAR_PREV_MONTH), nextLabel = str(K.CALENDAR_NEXT_MONTH),
            onShow = { start -> select(carryInto(selected, start, ChronoUnit.MONTHS)) },
            testTag = "month-pager", modifier = Modifier.weight(1f),
        ) { month -> MonthGrid(month.year, month.monthValue, state.range, selected, onDay = drill, modifier = Modifier.fillMaxSize()) }
    }
}

@Composable
private fun ListBody(vm: MemberAppointmentsViewModel, state: MemberAppointmentsState, onOpen: (String) -> Unit, modifier: Modifier) {
    val ctx = LocalStrings.current
    val c = LocalOmniColors.current
    val scope = rememberCoroutineScope()
    val list = state.list
    Column(modifier, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Segmented(
            options = listOf("upcoming" to str(K.APPOINTMENTS_UPCOMING), "history" to str(K.APPOINTMENTS_HISTORY)),
            selected = list.view,
            onSelect = { v -> scope.launch { vm.setList(v) } },
            testTag = "appt-view",
        )
        LazyColumn(
            Modifier.weight(1f).testTag("appt-list"),
            verticalArrangement = Arrangement.spacedBy(8.dp),
            contentPadding = PaddingValues(bottom = 8.dp),
        ) {
            list.error?.let { ref ->
                item(key = "error") { Banner(resolveError(ref, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("appt-error")) }
            }
            if (list.loaded && list.items.isEmpty()) {
                val key = if (list.view == "history") K.APPOINTMENTS_EMPTY_HISTORY else K.APPOINTMENTS_EMPTY_UPCOMING
                item(key = "empty") { MutedText(str(key), Modifier.testTag("appt-empty")) }
            }
            for (group in groupByDay(list.items)) {
                item(key = "day-${group.day}") {
                    Text(
                        dateText(group.day),
                        color = c.text,
                        style = MaterialTheme.typography.titleSmall,
                        modifier = Modifier.padding(top = 8.dp).semantics { heading() }.testTag("appt-day-${group.day}"),
                    )
                }
                items(group.items, key = { it.id }) { appt -> AppointmentRow(appt, ROLE, onClick = { onOpen(appt.id) }) }
            }
            if (list.hasMore) {
                item(key = "more") {
                    OmniButton(
                        str(K.APPOINTMENTS_LOAD_MORE),
                        onClick = { scope.launch { vm.loadMore() } },
                        variant = ButtonVariant.Secondary,
                        busy = list.busy,
                        modifier = Modifier.testTag("appt-load-more"),
                    )
                }
            }
        }
    }
}
