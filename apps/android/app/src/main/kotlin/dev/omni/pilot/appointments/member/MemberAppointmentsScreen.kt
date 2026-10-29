package dev.omni.pilot.appointments.member

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.Box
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.AppointmentRow
import dev.omni.pilot.appointments.CalendarView
import dev.omni.pilot.appointments.defaultView
import dev.omni.pilot.calendar.DayTimeline
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.calendar.MonthGrid
import dev.omni.pilot.calendar.PeriodHeader
import dev.omni.pilot.calendar.ViewSwitch
import dev.omni.pilot.calendar.WeekGrid
import dev.omni.pilot.calendar.dateText
import dev.omni.pilot.calendar.groupByDay
import dev.omni.pilot.calendar.monthTitle
import dev.omni.pilot.calendar.weekTitle
import dev.omni.pilot.appointments.WeekStrip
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
import dev.omni.pilot.ui.Segmented
import dev.omni.pilot.ui.contentBottomPadding
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.LocalDate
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
) {
    val state by vm.state.collectAsState()
    val c = LocalOmniColors.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(vm) { vm.refresh() }
    LaunchedEffect(vm) { vm.watch() }

    val stored by remember(prefs) { prefs.calendarView(ROLE).map<CalendarView?, Stored> { Stored.Value(it) } }
        .collectAsState(Stored.Loading)
    // Opening a day from the week or month shows the day without changing the remembered view.
    var drilled by remember { mutableStateOf<CalendarView?>(null) }
    val remembered = (stored as? Stored.Value)?.view ?: defaultView(ROLE)
    val view = drilled ?: remembered
    var selectedIso by rememberSaveable { mutableStateOf(JerusalemTime.today().toString()) }
    val selected = LocalDate.parse(selectedIso)
    val select = { d: LocalDate -> selectedIso = d.toString() }
    val drill = { d: LocalDate -> select(d); drilled = CalendarView.day }

    val underBar = LocalBottomInset.current > 0.dp
    val insets = if (underBar) WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal) else WindowInsets.safeDrawing
    Box(modifier.fillMaxSize().background(c.bg).windowInsetsPadding(insets).testTag("member-appointments")) {
        Column(Modifier.fillMaxSize().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(
                str(K.TABS_APPOINTMENTS),
                style = MaterialTheme.typography.headlineSmall,
                color = c.text,
                modifier = Modifier.padding(top = 24.dp).semantics { heading() },
            )
            MemberTop(state, onBookSelf)
            ViewSwitch(
                selected = view,
                onSelect = { v ->
                    drilled = null
                    scope.launch { prefs.setCalendarView(ROLE, v) }
                },
            )
            if (stored is Stored.Value) {
                val body = Modifier.weight(1f).padding(bottom = contentBottomPadding(8.dp))
                when (view) {
                    CalendarView.day -> DayBody(vm, state, selected, select, onOpen, body)
                    CalendarView.week -> WeekBody(vm, state, selected, select, drill, onOpen, body)
                    CalendarView.month -> MonthBody(vm, state, selected, select, drill, body)
                    CalendarView.list -> ListBody(vm, state, onOpen, body)
                }
            }
        }
    }
}

@Composable
private fun MemberTop(state: MemberAppointmentsState, onBookSelf: () -> Unit) {
    val member = state.member ?: return
    val uri = LocalUriHandler.current
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        member.credit?.let { MutedText(str(K.APPOINTMENTS_WORKOUTS_LEFT, "n" to it.available), Modifier.testTag("workouts-left")) }
        if (!member.bookable) {
            Banner(str(K.APPOINTMENTS_REJOIN), modifier = Modifier.testTag("rejoin"))
        } else if (state.trainerName != null) {
            OmniButton(str(K.APPOINTMENTS_BOOK_WITH, "trainer" to state.trainerName), onClick = onBookSelf, modifier = Modifier.testTag("book-self"))
        } else {
            MutedText(str(K.APPOINTMENTS_NO_TRAINER), Modifier.testTag("no-trainer"))
            state.branchWhatsapp?.let { url ->
                OmniButton(
                    str(K.APPOINTMENTS_MESSAGE_BRANCH),
                    onClick = { runCatching { uri.openUri(url) } },
                    variant = ButtonVariant.Secondary,
                    modifier = Modifier.testTag("message-branch"),
                )
            }
        }
    }
}

@Composable
private fun RangeError(state: MemberAppointmentsState) {
    val ctx = LocalStrings.current
    state.rangeError?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("calendar-error")) }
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
        PeriodHeader(
            title = weekTitle(week),
            prevLabel = str(K.APPOINTMENTS_PREV_WEEK),
            nextLabel = str(K.APPOINTMENTS_NEXT_WEEK),
            onPrev = { select(selected.minusDays(7)) },
            onNext = { select(selected.plusDays(7)) },
            onToday = if (JerusalemTime.today() in week) null else ({ select(JerusalemTime.today()) }),
            testTag = "week-header",
        )
        WeekStrip(week, selected, onSelect = select)
        RangeError(state)
        val empty = state.rangeLoaded && state.range.none { JerusalemTime.localDate(it.starts_at) == selected }
        if (empty) MutedText(str(K.CALENDAR_EMPTY_DAY), Modifier.testTag("day-empty"))
        DayTimeline(
            day = selected,
            appts = state.range,
            free = emptyList(),
            onAppointment = onOpen,
            onFree = null,
            modifier = Modifier.weight(1f),
            viewer = ROLE,
        )
    }
}

@Composable
private fun CountLine(count: Int, emptyKey: String) {
    MutedText(
        when (count) {
            0 -> str(emptyKey)
            1 -> str(K.CALENDAR_COUNT_ONE)
            else -> str(K.CALENDAR_COUNT, "n" to count)
        },
        Modifier.testTag("view-count"),
    )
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
        PeriodHeader(
            title = weekTitle(week),
            prevLabel = str(K.APPOINTMENTS_PREV_WEEK),
            nextLabel = str(K.APPOINTMENTS_NEXT_WEEK),
            onPrev = { select(selected.minusDays(7)) },
            onNext = { select(selected.plusDays(7)) },
            onToday = if (JerusalemTime.today() in week) null else ({ select(JerusalemTime.today()) }),
            testTag = "week-header",
        )
        RangeError(state)
        if (state.rangeLoaded) CountLine(state.range.size, K.CALENDAR_EMPTY_WEEK)
        WeekGrid(week, state.range, onDay = drill, onAppointment = onOpen, modifier = Modifier.weight(1f), viewer = ROLE)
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
    val counts = remember(state.range) { state.range.groupingBy { JerusalemTime.localDate(it.starts_at) }.eachCount() }
    Column(modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        PeriodHeader(
            title = monthTitle(first.year, first.monthValue),
            prevLabel = str(K.CALENDAR_PREV_MONTH),
            nextLabel = str(K.CALENDAR_NEXT_MONTH),
            onPrev = { select(first.minusMonths(1)) },
            onNext = { select(first.plusMonths(1)) },
            onToday = if (JerusalemTime.today().withDayOfMonth(1) == first) null else ({ select(JerusalemTime.today()) }),
            testTag = "month-header",
        )
        RangeError(state)
        if (state.rangeLoaded) CountLine(state.range.size, K.CALENDAR_EMPTY_MONTH)
        MonthGrid(first.year, first.monthValue, counts, selected, onDay = drill)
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
