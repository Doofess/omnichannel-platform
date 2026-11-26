package dev.omni.pilot.home

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.appointments.ColourBar
import dev.omni.pilot.appointments.appointmentBarColor
import dev.omni.pilot.appointments.blockLook
import dev.omni.pilot.appointments.otherParty
import dev.omni.pilot.appointments.typeName
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.calendar.dateText
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.requests.RequestsModel
import dev.omni.pilot.requests.RequestsSection
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniCard
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.Instant
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay

/**
 * Home, titled with a greeting by the hour in Israel and the person's [name] ("Good morning, Dana Levi"; the greeting alone with
 * no name). The greeting is re-read from [now] at each boundary (05:00, 12:00, 17:00, 22:00), so an open Home changes by itself.
 * The tab label stays "Home". The next appointment as a card that runs [onOpen] with its id, or a line saying there is none. A role that decides or
 * files credit requests also gets the requests section from [requests] (D327), whether or not it has a next card; [scope] is
 * the app scope its decisions are written on; a recent decision there runs [onOpenRequest] with the request's id. A role with a Sales section gets its card, which runs [onSales] (D328). A role
 * with none of these keeps the "coming soon" line.
 * A role that books tours also gets a New tour card that runs [onNewTour]. Every staff role gets a Members card that runs [onMembers],
 * right after the next-appointment card or line and the New tour card, above the requests (D417).
 * Tags: `home`, `home-new-tour`, `home-members`, `next-appointment`, `home-empty`, `home-error`, `home-sales`, `home-staff`, `home-desk`, and the section's own (`requests-section`).
 */
@Composable
fun HomeScreen(
    vm: HomeViewModel,
    onOpen: (String) -> Unit,
    modifier: Modifier = Modifier,
    onSales: () -> Unit = {},
    onStaff: () -> Unit = {},
    onDesk: () -> Unit = {},
    onNewTour: () -> Unit = {},
    onMembers: () -> Unit = {},
    requests: RequestsModel? = null,
    onOpenRequest: (String) -> Unit = {},
    scope: CoroutineScope = rememberCoroutineScope(),
    name: String? = null,
    now: () -> Instant = Instant::now,
) {
    val state by vm.state.collectAsState()
    val ctx = LocalStrings.current
    val showsRequests = requests?.sees == true
    LaunchedEffect(vm) { vm.refresh() }
    LaunchedEffect(vm) { vm.watch() }
    LaunchedEffect(requests) { requests?.refresh() }
    LaunchedEffect(requests) { requests?.watch() }
    // The greeting follows the hour in Israel and is read again at each boundary, so a Home left open changes by itself.
    var shownAt by remember { mutableStateOf(now()) }
    LaunchedEffect(Unit) {
        while (true) {
            val wait = nextGreetingChange(now()).toEpochMilli() - now().toEpochMilli()
            delay(wait.coerceAtLeast(1L))
            shownAt = now()
        }
    }
    // A wait does not run while the phone sleeps: coming back to the front reads the hour again.
    LifecycleResumeEffect(Unit) {
        shownAt = now()
        onPauseOrDispose {}
    }
    val part = dayPart(shownAt)
    val greeting = str(part.key)
    val title = if (name.isNullOrBlank()) greeting else str(K.GREETING_NAMED, "greeting" to greeting, "name" to name)
    Screen(title = title, icon = part.icon, modifier = modifier.testTag("home")) {
        if (!vm.showsNext && !showsRequests && !vm.seesSales && !vm.seesStaff && !vm.seesDesk && !vm.booksTours && !vm.seesMembers) {
            MutedText(str(K.TABS_COMING_SOON))
            return@Screen
        }
        if (vm.showsNext) {
            state.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("home-error")) }
            val next = state.next
            when {
                next != null -> NextAppointmentCard(next, vm, onOpen)
                state.loaded -> MutedText(str(K.APPOINTMENTS_EMPTY_UPCOMING), Modifier.testTag("home-empty"))
            }
        }
        if (vm.booksTours) LinkCard(str(K.TOURS_NEW_TITLE), "home-new-tour", onNewTour)
        if (vm.seesMembers) LinkCard(str(K.MEMBERS_TITLE), "home-members", onMembers)
        if (requests != null && showsRequests) RequestsSection(requests, scope, onOpen = onOpenRequest)
        if (vm.seesSales) LinkCard(str(K.SALES_TITLE), "home-sales", onSales)
        if (vm.seesStaff) LinkCard(str(K.STAFF_TITLE), "home-staff", onStaff)
        if (vm.seesDesk) LinkCard(str(K.DESK_TITLE), "home-desk", onDesk)
    }
}

/** A Home card that opens another page: its [label] in bold, tagged [tag]. */
@Composable
private fun LinkCard(label: String, tag: String, onOpen: () -> Unit) {
    val c = LocalOmniColors.current
    OmniCard(onClick = onOpen, modifier = Modifier.fillMaxWidth().testTag(tag)) {
        Row(Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(label, color = c.text, fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
private fun NextAppointmentCard(appt: Appointment, vm: HomeViewModel, onOpen: (String) -> Unit) {
    val c = LocalOmniColors.current
    val look = blockLook(appt)
    val who = otherParty(appt, vm.role)
    val struck = if (look.cancelled) TextDecoration.LineThrough else null
    OmniCard(onClick = { onOpen(appt.id) }, modifier = Modifier.fillMaxWidth().testTag("next-appointment")) {
        Row(
            Modifier.fillMaxWidth().height(IntrinsicSize.Min).heightIn(min = 64.dp).semantics(mergeDescendants = true) { appointmentBarColor = look.bar },
        ) {
            ColourBar(look)
            Column(Modifier.weight(1f).padding(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                MutedText(str(K.HOME_NEXT_TITLE))
                Text(dateText(JerusalemTime.localDate(appt.starts_at)), color = c.text, fontWeight = FontWeight.Bold, textDecoration = struck)
                Text(
                    JerusalemTime.formatRange(appt.starts_at, appt.ends_at),
                    color = c.text, fontWeight = FontWeight.Bold, textDecoration = struck,
                    style = MaterialTheme.typography.bodyMedium.merge(TextStyle(textDirection = TextDirection.Ltr)),
                )
                Text(typeName(appt), color = c.text, textDecoration = struck)
                if (who.isNotEmpty()) MutedText(who)
            }
        }
    }
}
