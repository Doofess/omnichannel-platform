package dev.omni.pilot.appointments.member

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.appointments.TimeChips
import dev.omni.pilot.appointments.WeekStrip
import dev.omni.pilot.appointments.noCreditCode
import dev.omni.pilot.appointments.typeName
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.calendar.PeriodHeader
import dev.omni.pilot.calendar.dateText
import dev.omni.pilot.calendar.weekTitle
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.Segmented
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.launch
import kotlinx.coroutines.CoroutineStart

/**
 * A member books their trainer: a week strip of the next 14 days, the published times of the chosen day, and a centred
 * confirm window (D236). A member never sees drafts or free windows. [onDone] runs once the booking succeeded.
 */
@Composable
fun SelfBookingScreen(vm: SelfBookingViewModel, onDone: () -> Unit, modifier: Modifier = Modifier, onBooked: ((Appointment) -> Unit)? = null) {
    val state by vm.state.collectAsState()
    val ctx = LocalStrings.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(vm) { vm.load() }
    LaunchedEffect(state.done) {
        val done = state.done
        if (done != null) {
            Feedback.show(K.FEEDBACK_BOOKED)
            // [onBooked], when given, takes over from [onDone] and gets the saved appointment (Home opens it in Appointments, D414).
            if (onBooked != null) onBooked(done) else onDone()
        }
    }

    Screen(title = str(K.APPOINTMENTS_BOOK_TITLE), icon = AppIcons.CalendarCheck, modifier = modifier.testTag("self-booking")) {
        state.workoutsLeft?.let { Banner(str(K.APPOINTMENTS_WORKOUTS_LEFT, "n" to it), modifier = Modifier.testTag("self-booking-workouts")) }
        state.couplesLeft?.let { Banner(str(K.MEMBER_COUPLES_LEFT, "n" to it), modifier = Modifier.testTag("self-booking-couples")) }
        // Several types: the member picks one first, and the choice stays on show above the times so another can be picked
        // (Expo hides it after a pick, `SelfBooking.tsx:153`, and has no way back).
        if (state.types.size > 1) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.testTag("type-step")) {
                MutedText(str(K.APPOINTMENTS_CHOOSE_TYPE))
                Segmented(
                    options = state.types.map { it.id to typeName(ctx.lang, it.name_he, it.name_en) },
                    selected = state.type?.id ?: "",
                    onSelect = { id -> scope.launch { vm.pickType(id) } },
                    testTag = "type",
                    disabled = state.typeOptions.filter { it.block != null }.map { it.type.id }.toSet(),
                )
            }
        }
        if (!state.confirmOpen) {
            state.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("book-error")) }
        }
        val eligibility = state.eligibility
        when {
            state.noTrainer -> MutedText(str(K.APPOINTMENTS_TRAINER_MISSING), Modifier.testTag("book-no-trainer"))
            // The assigned trainer's access is off (D499): no times, only the reason.
            state.provider?.taking_bookings == false ->
                MutedText(str(K.BOOKING_TRAINER_UNAVAILABLE, "name" to state.provider!!.display_name), Modifier.testTag("book-trainer-unavailable"))
            state.typeOptions.isNotEmpty() && state.typeOptions.all { it.block != null } ->
                Banner(resolveError(noCreditCode(state.credit), ctx), modifier = Modifier.testTag("book-ineligible"))
            eligibility == null -> Unit
            !eligibility.bookable -> Banner(
                resolveError(eligibility.reason_codes.firstOrNull() ?: "NO_CREDIT", ctx),
                modifier = Modifier.testTag("book-ineligible"),
            )
            state.starts.isEmpty() -> MutedText(str(K.APPOINTMENTS_NO_TIMES_ANY), Modifier.testTag("book-no-times"))
            else -> Times(vm, state)
        }
    }

    if (state.confirmOpen) {
        val provider = state.provider
        val type = state.type
        val chosen = state.chosen
        OmniDialog(title = str(K.APPOINTMENTS_BOOK_TITLE), onDismiss = vm::dismissConfirm, canDismiss = { !vm.state.value.busy }, testTag = "book-dialog") {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (provider != null && type != null && chosen != null) {
                    Text(
                        str(
                            K.APPOINTMENTS_BOOK_SUMMARY,
                            "type" to typeName(ctx.lang, type.name_he, type.name_en),
                            "trainer" to provider.display_name,
                            "day" to dateText(JerusalemTime.localDate(chosen.starts_at)),
                            "time" to JerusalemTime.formatTime(chosen.starts_at),
                        ),
                        color = LocalOmniColors.current.text,
                        modifier = Modifier.testTag("book-summary"),
                    )
                }
                state.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("book-dialog-error")) }
                OmniButton(
                    str(K.APPOINTMENTS_BOOK_CONFIRM),
                    onClick = { scope.launch(start = CoroutineStart.UNDISPATCHED) { vm.confirm() } },
                    busy = state.busy,
                    modifier = Modifier.testTag("book-confirm"),
                )
            }
        }
    }
}

@Composable
private fun Times(vm: SelfBookingViewModel, state: SelfBookingState) {
    val shown = state.shown ?: return
    val week = JerusalemTime.weekOf(shown)
    val none = week.filter { it !in state.starts }.toSet()
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        MutedText(str(K.APPOINTMENTS_CHOOSE_DAY))
        PeriodHeader(
            title = weekTitle(week),
            prevLabel = str(K.APPOINTMENTS_PREV_WEEK),
            nextLabel = str(K.APPOINTMENTS_NEXT_WEEK),
            onPrev = if (state.canPrev) vm::prevWeek else null,
            onNext = if (state.canNext) vm::nextWeek else null,
            testTag = "week-header",
        )
        if (state.jumped) Banner(str(K.BOOKING_JUMPED), modifier = Modifier.testTag("week-jumped"))
        WeekStrip(week, state.selectedDay, onSelect = vm::selectDay, none = none)
        if (none.size == week.size) MutedText(str(K.APPOINTMENTS_NO_TIMES), Modifier.testTag("week-no-times"))
        val day = state.selectedDay
        if (day != null) {
            MutedText(str(K.APPOINTMENTS_CHOOSE_TIME))
            TimeChips(state.starts[day].orEmpty(), state.chosen?.starts_at, onSelect = vm::choose, showDraft = false)
        }
        if (state.chosen != null) {
            OmniButton(str(K.APPOINTMENTS_BOOK_ACTION), onClick = vm::openConfirm, modifier = Modifier.testTag("book-open"))
        }
    }
}
