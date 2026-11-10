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
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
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
import kotlinx.coroutines.CoroutineScope

/**
 * Home: the next appointment as a card that runs [onOpen] with its id, or a line saying there is none. A role that decides or
 * files credit requests also gets the requests section from [requests] (D327), whether or not it has a next card; [scope] is
 * the app scope its decisions are written on. A role with a Sales section gets its card, which runs [onSales] (D328). A role
 * with none of these keeps the "coming soon" line.
 * A role that books tours also gets a New tour card that runs [onNewTour].
 * Tags: `home`, `home-new-tour`, `next-appointment`, `home-empty`, `home-error`, `home-sales`, `home-staff`, `home-desk`, and the section's own (`requests-section`).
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
    requests: RequestsModel? = null,
    scope: CoroutineScope = rememberCoroutineScope(),
) {
    val state by vm.state.collectAsState()
    val ctx = LocalStrings.current
    val showsRequests = requests?.sees == true
    LaunchedEffect(vm) { vm.refresh() }
    LaunchedEffect(vm) { vm.watch() }
    LaunchedEffect(requests) { requests?.refresh() }
    LaunchedEffect(requests) { requests?.watch() }
    Screen(title = str(K.TABS_HOME), modifier = modifier.testTag("home")) {
        if (!vm.showsNext && !showsRequests && !vm.seesSales && !vm.seesStaff && !vm.seesDesk && !vm.booksTours) {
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
        if (vm.booksTours) NewTourCard(onNewTour)
        if (requests != null && showsRequests) RequestsSection(requests, scope)
        if (vm.seesSales) SalesCard(onSales)
        if (vm.seesStaff) StaffCard(onStaff)
        if (vm.seesDesk) DeskCard(onDesk)
    }
}

@Composable
private fun NewTourCard(onOpen: () -> Unit) {
    val c = LocalOmniColors.current
    OmniCard(onClick = onOpen, modifier = Modifier.fillMaxWidth().testTag("home-new-tour")) {
        Row(Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("◆ " + str(K.TOURS_NEW), color = c.text, fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
private fun SalesCard(onOpen: () -> Unit) {
    val c = LocalOmniColors.current
    OmniCard(onClick = onOpen, modifier = Modifier.fillMaxWidth().testTag("home-sales")) {
        Row(Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(str(K.SALES_TITLE), color = c.text, fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
private fun StaffCard(onOpen: () -> Unit) {
    val c = LocalOmniColors.current
    OmniCard(onClick = onOpen, modifier = Modifier.fillMaxWidth().testTag("home-staff")) {
        Row(Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(str(K.STAFF_TITLE), color = c.text, fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
private fun DeskCard(onOpen: () -> Unit) {
    val c = LocalOmniColors.current
    OmniCard(onClick = onOpen, modifier = Modifier.fillMaxWidth().testTag("home-desk")) {
        Row(Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(str(K.DESK_TITLE), color = c.text, fontWeight = FontWeight.Bold)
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
