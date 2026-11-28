package dev.omni.pilot.appointments.staff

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
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import dev.omni.pilot.appointments.search.AppointmentSearchPage
import dev.omni.pilot.appointments.search.AppointmentSearchViewModel
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import dev.omni.pilot.api.model.FreeWindow
import dev.omni.pilot.appointments.AppointmentRow
import dev.omni.pilot.appointments.CalendarView
import dev.omni.pilot.appointments.WeekStrip
import dev.omni.pilot.calendar.CalendarTopBar
import dev.omni.pilot.calendar.DayTimeline
import dev.omni.pilot.calendar.PeriodPager
import dev.omni.pilot.calendar.carryInto
import dev.omni.pilot.calendar.periodStart
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.calendar.MonthGrid
import dev.omni.pilot.calendar.WeekGrid
import dev.omni.pilot.calendar.dateText
import dev.omni.pilot.calendar.todayIsAway
import dev.omni.pilot.calendar.groupByDay
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.tours.TourRow
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.LocalBottomInset
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.contentBottomPadding
import dev.omni.pilot.ui.AddFab
import dev.omni.pilot.calendar.MonthLabel
import androidx.compose.ui.unit.DpSize
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.temporal.ChronoUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * The first offered start inside [window] (its start included, its end not), or null when none is. [offered] is the
 * server's list of bookable starts for the day; the app does not work starts out itself (D274).
 */
fun firstOfferedStart(window: FreeWindow, offered: List<dev.omni.pilot.api.model.OfferedStart>): String? {
    val from = Instant.parse(window.starts_at)
    val to = Instant.parse(window.ends_at)
    return offered
        .map { it.starts_at to Instant.parse(it.starts_at) }
        .filter { (_, at) -> !at.isBefore(from) && at.isBefore(to) }
        .minByOrNull { it.second }
        ?.first
}

/**
 * The staff Appointments tab: whose calendar (a picker, locked for a trainer), the four views of that provider and a
 * floating "+" to book. Starts on Day. Free time in the Day view opens booking at its first offered start.
 * [onBook] gets the day, the start (null when none is chosen) and the provider's id (null from the + button: the form opens with the day only).
 *
 * A role that reads tours also gets tour entries in the picker (My tours first for a receptionist). On one, the four views
 * show the tours of that giver, the plus button opens New tour ([onBookTour] gets the day and the giver, null for My
 * tours) and a tour opens through [onOpenTour].
 *
 * The top row is [CalendarTopBar] (D423: the month title, Today only while today is not on show, the view menu); no body
 * has arrows or a period header. A swipe moves the period (D422): the Day timeline by day, the Week grid and the Day's
 * week strip by week (sideways, in reading order), the Month grid by month (up and down), each through a [PeriodPager]
 * that gives a screen reader the previous and next words as actions.
 *
 * In the Week view a tap on an empty spot of a day column does what the plus button does, for that day, under the same
 * conditions (D420): it books at the tapped hour, or opens New tour on a tour entry.
 */
@Composable
fun StaffCalendarScreen(
    vm: StaffCalendarViewModel,
    onOpen: (String) -> Unit,
    onBook: (day: LocalDate, start: String?, provider: String?) -> Unit,
    modifier: Modifier = Modifier,
    onOpenTour: (String) -> Unit = {},
    onBookTour: (day: LocalDate, giver: String?) -> Unit = { _, _ -> },
    /** The appointment search (S31): without it the pill has no search button. */
    search: AppointmentSearchViewModel? = null,
) {
    val state by vm.state.collectAsState()
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(vm) { vm.start() }
    LaunchedEffect(vm) { vm.watch() }
    // D535: the view on show when the screen first showed its loaded view; Back returns straight to it while another view shows.
    // Per model: the same place in the shell given another role's calendar starts that role's own first view.
    var firstView by rememberSaveable(vm) { mutableStateOf<CalendarView?>(null) }
    LaunchedEffect(vm, state.ready) { if (state.ready && firstView == null) firstView = state.view }
    // Only once the page has settled: while pages change, Back belongs to the change (shell/Tabs.kt).
    val settled by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    BackHandler(enabled = settled == Lifecycle.State.RESUMED && firstView != null && state.view != firstView) {
        firstView?.let { first -> scope.launch { vm.setView(first) } }
    }

    // S31: the search page over the calendar; its Back is composed after the one above, so it takes Back first and leaves the view as it was.
    var searching by rememberSaveable { mutableStateOf(false) }
    BackHandler(enabled = searching && search != null) {
        searching = false
        search?.clear()
    }

    val underBar = LocalBottomInset.current > 0.dp
    val insets = if (underBar) WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal) else WindowInsets.safeDrawing
    // The floating plus shows on a bookable tour calendar, or with a provider picked by someone who may book; the month
    // keeps its corner clear only while it shows.
    val addShown = if (state.tourKey != null) state.tourBookable else state.provider != null && state.canBook
    Box(modifier.fillMaxSize().background(c.bg).windowInsetsPadding(insets).testTag("staff-calendar")) {
        // S31: while the search page is over it, a screen reader sees the page only; the calendar stays composed, so its view,
        // day and scroll are as they were when the search closes.
        Box(Modifier.fillMaxSize().then(if (searching) Modifier.clearAndSetSemantics {} else Modifier)) {
            Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                val today = JerusalemTime.today()
                val away = todayIsAway(state.view, state.selected, today)
                CalendarTopBar(
                    view = state.view,
                    selected = state.selected,
                    onView = { v -> scope.launch { vm.setView(v) } },
                    onToday = if (away) ({ scope.launch { vm.select(today) } }) else null,
                    modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp),
                    people = peopleMenu(state, vm::kindOf, { id -> scope.launch { vm.setProvider(id) } }, { key -> scope.launch { vm.setTours(key) } }),
                    onSearch = if (search != null) ({ searching = true }) else null,
                )
                state.error?.let { ref ->
                    Banner(resolveError(ref, ctx), tone = BannerTone.Danger, modifier = Modifier.padding(horizontal = 16.dp).testTag("calendar-error"))
                }
                if (state.ready) {
                    // The lists keep the page's margins; the Day, Week and Month grids fill the width and end at the bar (D533).
                    val body = Modifier.weight(1f).padding(horizontal = 16.dp).padding(bottom = contentBottomPadding(8.dp))
                    val grid = Modifier.weight(1f).padding(bottom = contentBottomPadding(0.dp))
                    when (state.view) {
                        CalendarView.day -> DayBody(vm, state, scope, onOpen, onBook, grid, onOpenTour)
                        CalendarView.week -> WeekBody(vm, state, scope, onOpen, grid, onOpenTour, onBook, onBookTour)
                        CalendarView.month -> MonthBody(vm, state, scope, grid, addShown)
                        CalendarView.list -> if (state.tourKey != null) TourListBody(state, onOpenTour, body) else ListBody(vm, state, scope, onOpen, body)
                    }
                }
            }
            // A success note is drawn over the bottom of the page for four seconds: the button rises above it.
            val noteHeight = with(LocalDensity.current) { Feedback.heightPx.collectAsState().value.toDp() }
            if (addShown && state.tourKey != null) {
                AddFab(
                    onClick = { onBookTour(state.selected, state.tourKey.takeIf { it != MY_TOURS_KEY }) },
                    contentDescription = str(K.TOURS_NEW),
                    modifier = Modifier.align(Alignment.BottomEnd).padding(end = 16.dp, bottom = contentBottomPadding(16.dp + noteHeight)).testTag("add-tour"),
                )
            } else if (addShown) {
                AddFab(
                    onClick = { onBook(state.selected, null, null) },
                    contentDescription = str(K.APPOINTMENTS_ADD_BOOKING),
                    modifier = Modifier.align(Alignment.BottomEnd).padding(end = 16.dp, bottom = contentBottomPadding(16.dp + noteHeight)).testTag("add-booking"),
                )
            }
        }
        if (searching && search != null) {
            AppointmentSearchPage(search, vm.role, onOpen = onOpen, onOpenTour = onOpenTour, onClose = {
                searching = false
                search.clear()
            })
        }
    }
}

@Composable
private fun DayBody(
    vm: StaffCalendarViewModel,
    state: StaffCalendarState,
    scope: CoroutineScope,
    onOpen: (String) -> Unit,
    onBook: (LocalDate, String?, String?) -> Unit,
    modifier: Modifier,
    onOpenTour: (String) -> Unit,
) {
    val selected = state.selected
    val provider = state.provider
    val onFree: ((FreeWindow) -> Unit)? = if (state.tourKey == null && provider != null && state.canBook) {
        { window -> onBook(selected, firstOfferedStart(window, state.offered), provider.id) }
    } else {
        null
    }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        PeriodPager(
            period = periodStart(selected, ChronoUnit.WEEKS), unit = ChronoUnit.WEEKS, vertical = false,
            prevLabel = str(K.APPOINTMENTS_PREV_WEEK), nextLabel = str(K.APPOINTMENTS_NEXT_WEEK),
            onShow = { start -> scope.launch { vm.select(carryInto(selected, start, ChronoUnit.WEEKS)) } },
            testTag = "strip-pager",
            // The strip of day cards keeps the page margins; only the timeline under it runs edge to edge (D533).
            modifier = Modifier.padding(horizontal = 16.dp),
        ) { start -> WeekStrip(JerusalemTime.weekOf(start), selected, onSelect = { d -> scope.launch { vm.select(d) } }) }
        PeriodPager(
            period = selected, unit = ChronoUnit.DAYS, vertical = false,
            prevLabel = str(K.CALENDAR_PREV_DAY), nextLabel = str(K.CALENDAR_NEXT_DAY),
            onShow = { d -> scope.launch { vm.select(d) } },
            testTag = "day-pager", modifier = Modifier.weight(1f),
        ) { day ->
            val current = day == selected
            DayTimeline(
                day = day,
                appts = state.appts,
                free = if (current) state.free else emptyList(),
                onAppointment = onOpen,
                onFree = if (current) onFree else null,
                modifier = Modifier.fillMaxSize(),
                viewer = vm.role,
                tours = state.tours,
                onTour = onOpenTour,
            )
        }
    }
}

@Composable
private fun WeekBody(
    vm: StaffCalendarViewModel,
    state: StaffCalendarState,
    scope: CoroutineScope,
    onOpen: (String) -> Unit,
    modifier: Modifier,
    onOpenTour: (String) -> Unit,
    onBook: (LocalDate, String?, String?) -> Unit,
    onBookTour: (LocalDate, String?) -> Unit,
) {
    val selected = state.selected
    val week = JerusalemTime.weekOf(selected)
    val provider = state.provider
    val onSpot: ((LocalDate, LocalTime?) -> Unit)? = if (state.tourKey != null) {
        if (state.tourBookable) {
            { d, _ -> onBookTour(d, state.tourKey.takeIf { it != MY_TOURS_KEY }) }
        } else {
            null
        }
    } else if (provider != null && state.canBook) {
        { d, t -> onBook(d, t?.let { d.atTime(it).atZone(JerusalemTime.ZONE).toInstant().toString() }, provider.id) }
    } else {
        null
    }
    val spotLabel = if (state.tourKey != null) str(K.TOURS_NEW) else str(K.APPOINTMENTS_ADD_BOOKING)
    PeriodPager(
        period = week.first(), unit = ChronoUnit.WEEKS, vertical = false,
        prevLabel = str(K.APPOINTMENTS_PREV_WEEK), nextLabel = str(K.APPOINTMENTS_NEXT_WEEK),
        onShow = { start -> scope.launch { vm.select(carryInto(selected, start, ChronoUnit.WEEKS)) } },
        testTag = "week-pager", modifier = modifier,
    ) { start ->
        WeekGrid(
            JerusalemTime.weekOf(start), state.appts,
            onDay = { d -> scope.launch { vm.openDay(d) } },
            onAppointment = onOpen,
            modifier = Modifier.fillMaxSize(),
            viewer = vm.role,
            tours = state.tours,
            onTour = onOpenTour,
            onSpot = onSpot,
            spotLabel = spotLabel,
        )
    }
}

@Composable
private fun MonthBody(vm: StaffCalendarViewModel, state: StaffCalendarState, scope: CoroutineScope, modifier: Modifier, addShown: Boolean) {
    val selected = state.selected
    val first = selected.withDayOfMonth(1)
    PeriodPager(
        period = first, unit = ChronoUnit.MONTHS, vertical = true,
        prevLabel = str(K.CALENDAR_PREV_MONTH), nextLabel = str(K.CALENDAR_NEXT_MONTH),
        onShow = { start -> scope.launch { vm.select(carryInto(selected, start, ChronoUnit.MONTHS)) } },
        testTag = "month-pager", modifier = modifier,
    ) { month ->
        MonthGrid(
            month.year, month.monthValue, state.appts, selected,
            onDay = { d -> scope.launch { vm.openDay(d) } },
            modifier = Modifier.fillMaxSize(),
            tours = state.tours,
            label = MonthLabel.FirstName,
            endReserve = if (addShown) DpSize(72.dp, 72.dp) else DpSize.Zero,
        )
    }
}

/** The tours of the next two weeks of the giver on show, by day (tour entries have no appointment list). An empty list shows nothing (D419). Tags: `tour-list`, `tour-row-<id>`. */
@Composable
private fun TourListBody(state: StaffCalendarState, onOpenTour: (String) -> Unit, modifier: Modifier) {
    val c = LocalOmniColors.current
    LazyColumn(
        modifier.testTag("tour-list"),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        contentPadding = PaddingValues(bottom = 8.dp),
    ) {
        val byDay = state.tours.groupBy { JerusalemTime.localDate(it.starts_at) }.toSortedMap()
        for ((day, rows) in byDay) {
            item(key = "day-$day") {
                Text(
                    dateText(day),
                    color = c.text,
                    style = MaterialTheme.typography.titleSmall,
                    modifier = Modifier.padding(top = 8.dp).semantics { heading() },
                )
            }
            items(rows, key = { it.id }) { t -> TourRow(t, onClick = { onOpenTour(t.id) }) }
        }
    }
}

@Composable
private fun ListBody(vm: StaffCalendarViewModel, state: StaffCalendarState, scope: CoroutineScope, onOpen: (String) -> Unit, modifier: Modifier) {
    val ctx = LocalStrings.current
    val c = LocalOmniColors.current
    val list = state.list
    LazyColumn(
        modifier.testTag("appt-list"),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        contentPadding = PaddingValues(bottom = 8.dp),
    ) {
        list.error?.let { ref ->
            item(key = "error") { Banner(resolveError(ref, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("appt-error")) }
        }
        if (list.loaded && list.items.isEmpty()) {
            item(key = "empty") { MutedText(str(K.APPOINTMENTS_EMPTY_UPCOMING), Modifier.testTag("appt-empty")) }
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
            items(group.items, key = { it.id }) { appt -> AppointmentRow(appt, vm.role, onClick = { onOpen(appt.id) }) }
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
