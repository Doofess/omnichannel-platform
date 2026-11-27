package dev.omni.pilot.appointments.staff

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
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
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.AppointmentTypeKind
import dev.omni.pilot.appointments.TimeChips
import dev.omni.pilot.appointments.TypeBlock
import dev.omni.pilot.appointments.reason
import dev.omni.pilot.appointments.WeekStrip
import dev.omni.pilot.appointments.typeName
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.calendar.PeriodHeader
import dev.omni.pilot.calendar.dateText
import dev.omni.pilot.calendar.weekTitle
import dev.omni.pilot.members.ConsultantDialog
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.strings.formFor
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.DropdownOption
import dev.omni.pilot.ui.EditButton
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniDropdown
import dev.omni.pilot.ui.RequiredLabel
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.formatPhone
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.LocalDate
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch

/**
 * The staff booking form: the type and the staff member who gives it (two dropdowns), the member, a day and a time, then a centred confirm window (D236) that
 * becomes the overlap or other-consultant window when the server asks. [onDone] gets the booked day.
 * Tags: `booking`, `book-type`, `book-type-<id>` (`book-type-tour`), `book-staff`, `book-staff-<id>`, `member-picked`, `member-change`, `book-sessions-left`, `book-notice`, `book-error`,
 * `week-header`, `book-open`, and per window `book-dialog`, `overlap-dialog`, `other-consultant-dialog`.
 */
// One scope for the whole screen: the parts below hide themselves when a call changes the state (paging hides the times,
// a refused time closes the window), and a scope of their own would cancel the read that follows.
@Composable
fun BookingScreen(
    vm: BookingViewModel,
    onDone: (LocalDate) -> Unit,
    onTour: (LocalDate?) -> Unit,
    modifier: Modifier = Modifier,
    onBooked: ((Appointment) -> Unit)? = null,
) {
    val state by vm.state.collectAsState()
    val ctx = LocalStrings.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(vm) { vm.load() }
    LaunchedEffect(state.done) {
        val done = state.done
        if (done != null) {
            Feedback.show(K.FEEDBACK_BOOKED)
            // [onBooked], when given, takes over from [onDone] and gets the saved appointment (Home opens it in Appointments, D414).
            if (onBooked != null) onBooked(done) else onDone(JerusalemTime.localDate(done.starts_at))
        }
    }

    Screen(title = str(K.APPOINTMENTS_BOOK_TITLE), icon = AppIcons.CalendarCheck, modifier = modifier.testTag("booking")) {
        if (state.confirm == null) {
            state.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("book-error")) }
        }
        if (state.memberFirst) {
            // The trainer picks the trainee first; the type follows under the member when there is a choice (D472).
            if (state.loaded && state.provider != null) MemberPart(vm, state, scope)
            if (state.member != null && state.typeOptions.size > 1) TypeStep(vm, state, scope)
        } else {
            if (state.loaded) Choices(vm, state, scope, onTour)
            if (state.provider != null && state.type != null) MemberPart(vm, state, scope)
        }
        // Shown whenever needsConsultant holds: BookingState.notices leaves CONSULTANT_REQUIRED to this part then (issue 48).
        if (state.needsConsultant) ConsultantPart(vm, state, scope)
        CreditPart(state)
        if (state.provider != null && state.type != null && state.timesLoaded) Times(vm, state, scope)
    }

    state.confirm?.let { Windows(vm, state, it, scope) }
    state.consultant?.let { model ->
        ConsultantDialog(model, onDone = { scope.launch { vm.consultantDone() } }, onDismiss = vm::closeConsultant)
    }
}

/** A counselling meeting needs the member to have a consultant: the notice, and the button that assigns one. */
@Composable
private fun ConsultantPart(vm: BookingViewModel, state: BookingState, scope: CoroutineScope) {
    val ctx = LocalStrings.current
    Banner(resolveError("CONSULTANT_REQUIRED", ctx), modifier = Modifier.testTag("book-consultant-required"))
    state.consultantError?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("book-consultant-error")) }
    OmniButton(
        str(K.BOOKING_CHOOSE_CONSULTANT), onClick = { scope.launch { vm.openConsultant() } },
        variant = ButtonVariant.Secondary, modifier = Modifier.testTag("book-choose-consultant"),
    )
}

/**
 * The type dropdown (with a Tour entry for a role that books tours) and under it the staff dropdown for that type. Choosing
 * Tour hands the form over to the new-tour form ([onTour], with the day). A trainer has no staff field.
 */
@Composable
private fun Choices(vm: BookingViewModel, state: BookingState, scope: CoroutineScope, onTour: (LocalDate?) -> Unit) {
    val lang = LocalStrings.current.lang
    val types = state.types.map { t ->
        val block = state.couplesBlocked[t.id]
        DropdownOption(t.id, typeName(lang, t.name_he, t.name_en), note = block?.reason(), enabled = block == null)
    } +
        if (state.tourOffered) listOf(DropdownOption(TOUR_TYPE_ID, str(K.TOURS_LABEL))) else emptyList()
    OmniDropdown(
        label = str(K.APPOINTMENTS_TYPE_LABEL),
        options = types,
        selected = state.type?.id,
        onPick = { id -> if (id == TOUR_TYPE_ID) onTour(state.day) else scope.launch { vm.setType(id) } },
        tag = "book-type",
        required = true,
    )
    if (!state.locked) {
        OmniDropdown(
            label = str(K.APPOINTMENTS_STAFF_LABEL),
            options = state.providers.map { DropdownOption(it.id, it.display_name) },
            selected = state.provider?.id,
            onPick = { id -> scope.launch { vm.setProvider(id) } },
            tag = "book-staff",
            required = true,
            enabled = state.type != null,
        )
    }
}

/** The type dropdown of the member-first form: a type the member cannot be booked into is disabled, with its reason beside it. */
@Composable
private fun TypeStep(vm: BookingViewModel, state: BookingState, scope: CoroutineScope) {
    val lang = LocalStrings.current.lang
    OmniDropdown(
        label = str(K.APPOINTMENTS_TYPE_LABEL),
        options = state.typeOptions.map { o ->
            DropdownOption(o.type.id, typeName(lang, o.type.name_he, o.type.name_en), note = o.block?.reason(), enabled = o.block == null)
        },
        selected = state.type?.id,
        onPick = { id -> scope.launch { vm.setType(id) } },
        tag = "book-type",
        required = true,
    )
}

@Composable
private fun MemberPart(vm: BookingViewModel, state: BookingState, scope: CoroutineScope) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val member = state.member
    if (member != null) {
        Row(Modifier.testTag("member-picked"), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f).testTag("member-picked-name"), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(state.pickedName ?: member.display_name, color = c.text)
                Text(formatPhone(member.phone_e164), color = c.text, style = TextStyle(textDirection = TextDirection.Ltr))
            }
            EditButton(str(K.APPOINTMENTS_MEMBER_CHANGE), onClick = vm::changeMember, modifier = Modifier.testTag("member-change"))
        }
    } else {
        state.dropped?.let {
            val text = Strings.tAbout(formFor(it.form_of_address), state.droppedReason ?: K.BOOKING_MEMBER_NOT_TRAINEE, ctx, mapOf("name" to it.display_name))
            Banner(text, modifier = Modifier.testTag("booking-member-dropped"))
        }
        val couples = state.type?.kind == AppointmentTypeKind.COUPLES_SESSION
        MutedText(str(K.APPOINTMENTS_CHOOSE_MEMBER))
        MemberSearch(
            required = true,
            text = state.search,
            results = state.results,
            searched = state.searched,
            error = state.searchError,
            onSearch = { text -> scope.launch { vm.search(text) } },
            onPick = { m -> scope.launch { vm.pickMember(m) } },
            hint = if (state.memberFirst) str(K.BOOKING_ONLY_WITH_WORKOUTS) else null,
            disabledReason = { m ->
                when {
                    !m.bookable -> str(K.APPOINTMENTS_MEMBER_INACTIVE)
                    // The trainer's form lists any trainee with workouts; its type step greys what cannot be booked.
                    state.memberFirst -> null
                    couples && m.couple_id == null -> Strings.tAbout(formFor(m.form_of_address), K.COUPLES_NOT_LINKED, ctx)
                    couples && m.couples_credit?.available == 0 -> str(K.MEMBER_COUPLES_LEFT, "n" to 0)
                    couples && m.partner?.couples_available == 0 -> TypeBlock.PARTNER_NO_COUPLES_WORKOUTS.reason()
                    else -> null
                }
            },
        )
    }
}

@Composable
private fun CreditPart(state: BookingState) {
    val ctx = LocalStrings.current
    val credit = state.credit
    // Member first with no type yet: the notices (no usable type) still show.
    if (credit == null && !state.memberFirst) return
    if (credit != null) {
        val line = when {
            state.counselling -> str(K.MEMBER_COUNSELLING_LEFT, "n" to credit.available)
            state.type?.kind == AppointmentTypeKind.COUPLES_SESSION -> str(K.MEMBER_COUPLES_LEFT, "n" to credit.available)
            else -> str(K.APPOINTMENTS_WORKOUTS_LEFT, "n" to credit.available)
        }
        MutedText(line, Modifier.testTag("book-sessions-left"))
    }
    for (n in state.notices) Banner(resolveError(n, ctx), modifier = Modifier.testTag("book-notice"))
}

@Composable
private fun Times(vm: BookingViewModel, state: BookingState, scope: CoroutineScope) {
    val shown = state.shown ?: return
    val week = JerusalemTime.weekOf(shown)
    val none = week.filter { it !in state.starts }.toSet()
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        MutedText(str(K.APPOINTMENTS_CHOOSE_DAY))
        PeriodHeader(
            title = weekTitle(week),
            prevLabel = str(K.APPOINTMENTS_PREV_WEEK),
            nextLabel = str(K.APPOINTMENTS_NEXT_WEEK),
            onPrev = if (state.canPrev) ({ scope.launch { vm.prevWeek() } }) else null,
            onNext = { scope.launch { vm.nextWeek() } },
            testTag = "week-header",
        )
        WeekStrip(week, state.day, onSelect = { d -> scope.launch { vm.selectDay(d) } }, none = none)
        val day = state.day
        val starts = day?.let { state.starts[it] }.orEmpty()
        if (day == null || starts.isEmpty()) {
            MutedText(str(K.APPOINTMENTS_NO_TIMES), Modifier.testTag("book-no-times"))
        } else {
            RequiredLabel(str(K.APPOINTMENTS_CHOOSE_TIME), required = true, modifier = Modifier.testTag("book-choose-time"), style = MaterialTheme.typography.bodyMedium, color = LocalOmniColors.current.muted)
            TimeChips(starts, state.chosen?.starts_at, onSelect = vm::choose, showDraft = true)
        }
        if (state.chosen != null) {
            OmniButton(str(K.APPOINTMENTS_BOOK_ACTION), onClick = vm::openConfirm, enabled = state.member != null, modifier = Modifier.testTag("book-open"))
        }
    }
}

@Composable
private fun Windows(vm: BookingViewModel, state: BookingState, step: ConfirmStep, scope: CoroutineScope) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val error = state.error?.let { resolveError(it, ctx) }
    val member = state.member
    when (step) {
        ConfirmStep.Summary -> OmniDialog(title = str(K.APPOINTMENTS_BOOK_TITLE), onDismiss = vm::dismissConfirm, canDismiss = { !vm.state.value.busy }, testTag = "book-dialog") {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                val type = state.type
                val chosen = state.chosen
                if (member != null && type != null && chosen != null) {
                    Text(
                        str(
                            K.APPOINTMENTS_BOOK_SUMMARY_STAFF,
                            "type" to typeName(ctx.lang, type.name_he, type.name_en),
                            "name" to (state.pickedName ?: member.display_name),
                            "trainer" to (state.provider?.display_name ?: ""),
                            "day" to dateText(JerusalemTime.localDate(chosen.starts_at)),
                            "time" to JerusalemTime.formatTime(chosen.starts_at),
                        ),
                        color = c.text,
                        modifier = Modifier.testTag("book-summary"),
                    )
                }
                error?.let { Banner(it, tone = BannerTone.Danger, modifier = Modifier.testTag("book-dialog-error")) }
                OmniButton(str(K.APPOINTMENTS_BOOK_CONFIRM), onClick = { scope.launch(start = CoroutineStart.UNDISPATCHED) { vm.confirm() } }, busy = state.busy, modifier = Modifier.testTag("book-confirm"))
            }
        }

        is ConfirmStep.Overlap -> OmniDialog(title = str(K.APPOINTMENTS_OVERLAP_TITLE), onDismiss = vm::dismissConfirm, canDismiss = { !vm.state.value.busy }, testTag = "overlap-dialog") {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                error?.let { Banner(it, tone = BannerTone.Danger, modifier = Modifier.testTag("overlap-error")) }
                Text(str(K.APPOINTMENTS_OVERLAP_BODY), color = c.text)
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    for (x in step.conflicts) {
                        Text(
                            dateText(JerusalemTime.localDate(x.starts_at)) + " " + isolate(JerusalemTime.formatRange(x.starts_at, x.ends_at)),
                            color = c.text,
                            modifier = Modifier.testTag("overlap-conflict"),
                        )
                    }
                }
                OmniButton(str(K.APPOINTMENTS_OVERLAP_CONFIRM), onClick = { scope.launch(start = CoroutineStart.UNDISPATCHED) { vm.confirmOverlap() } }, busy = state.busy, modifier = Modifier.testTag("overlap-confirm"))
            }
        }

        is ConfirmStep.OtherConsultant -> OmniDialog(title = str(K.BOOKING_OTHER_CONSULTANT_TITLE), onDismiss = vm::dismissConfirm, canDismiss = { !vm.state.value.busy }, testTag = "other-consultant-dialog") {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                error?.let { Banner(it, tone = BannerTone.Danger, modifier = Modifier.testTag("other-consultant-error")) }
                Text(
                    str(K.BOOKING_OTHER_CONSULTANT_BODY, "member" to (member?.display_name ?: ""), "assigned" to step.name, "chosen" to (state.provider?.display_name ?: "")),
                    color = c.text,
                )
                OmniButton(str(K.BOOKING_OTHER_CONSULTANT_CONFIRM), onClick = { scope.launch(start = CoroutineStart.UNDISPATCHED) { vm.confirmOtherConsultant() } }, busy = state.busy, modifier = Modifier.testTag("other-consultant-confirm"))
                OmniButton(str(K.COMMON_BACK), onClick = vm::dismissConfirm, variant = ButtonVariant.Secondary, enabled = !state.busy, modifier = Modifier.testTag("other-consultant-back"))
            }
        }
    }
}
