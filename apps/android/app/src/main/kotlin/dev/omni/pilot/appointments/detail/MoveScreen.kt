package dev.omni.pilot.appointments.detail

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.appointments.TimeChips
import dev.omni.pilot.appointments.WeekStrip
import dev.omni.pilot.appointments.typeName
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.calendar.PeriodHeader
import dev.omni.pilot.calendar.dateText
import dev.omni.pilot.calendar.weekTitle
import dev.omni.pilot.members.ProviderChips
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.RequiredLabel
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch

/**
 * Moves an appointment to another time with the same provider, type and length (port of `MoveForm.tsx`): a week strip, the
 * offered times, a required reason, then a centred confirm window that becomes the overlap window when the server asks.
 * [onDone] runs once after the move. Tags: `move`, `move-gone`, `move-error`, `week-header`,
 * `move-time-required`, `move-reason`, `move-open`, `move-dialog`, `move-summary`, `move-confirm`, `move-overlap-dialog`,
 * `move-overlap-confirm`.
 *
 * In hand-off mode ([MoveMode.Handoff], D136, port of `HandoffForm.tsx`) the same page first asks for the new trainer
 * (`trainer-<id>`, `handoff-none`, `handoff-trainer-required`), shows that trainer's published times only, and every tag
 * above starts with `handoff` instead of `move`; the banners `week-jumped` and `week-none-soon` also appear there.
 */
@Composable
fun MoveScreen(vm: MoveViewModel, onDone: () -> Unit, modifier: Modifier = Modifier) {
    val state by vm.state.collectAsState()
    val ctx = LocalStrings.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(vm) { vm.load() }
    LaunchedEffect(state.done) { if (state.done != null) onDone() }

    val tag = vm.mode.tag
    Screen(title = str(vm.mode.title), icon = AppIcons.Swap, modifier = modifier.testTag(tag), clearNote = true) {
        when {
            state.gone -> Text(str(K.INBOX_GONE), color = LocalOmniColors.current.text, modifier = Modifier.testTag("$tag-gone"))
            state.appt == null -> state.loadError?.let {
                Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("$tag-error"))
                OmniButton(str(K.COMMON_RETRY), onClick = { scope.launch { vm.load() } }, modifier = Modifier.testTag("$tag-retry"))
            }
            else -> Form(vm, state, scope)
        }
    }
    if (!state.gone) state.confirm?.let { Windows(vm, state, it, scope) }
}

@Composable
private fun Form(vm: MoveViewModel, state: MoveState, scope: CoroutineScope) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val tag = vm.mode.tag
    val handoff = vm.mode == MoveMode.Handoff
    if (state.confirm == null) {
        state.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("$tag-error")) }
    }
    if (handoff) Trainers(vm, state, scope)
    val shown = state.shown
    if (shown != null && state.timesLoaded && (!handoff || state.target != null)) {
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
            if (state.jumped) Banner(str(K.BOOKING_JUMPED), modifier = Modifier.testTag("week-jumped"))
            if (state.noneSoon) Banner(str(K.BOOKING_NONE_SOON), modifier = Modifier.testTag("week-none-soon"))
            WeekStrip(week, state.day, onSelect = { d -> scope.launch { vm.selectDay(d) } }, none = none)
            val starts = state.day?.let { state.starts[it] }.orEmpty()
            if (starts.isEmpty()) {
                MutedText(str(K.APPOINTMENTS_NO_TIMES), Modifier.testTag("$tag-no-times"))
            } else {
                RequiredLabel(str(K.APPOINTMENTS_CHOOSE_TIME), required = true, modifier = Modifier.testTag("$tag-choose-time"), style = MaterialTheme.typography.bodyMedium, color = c.muted)
                TimeChips(starts, state.chosen?.starts_at, onSelect = vm::choose, showDraft = !handoff)
            }
        }
    }
    if (state.timeMissing) Text(str(K.APPOINTMENTS_TIME_REQUIRED), color = c.danger, modifier = Modifier.testTag("$tag-time-required"))
    OmniTextField(
        value = state.reason,
        onValueChange = vm::setReason,
        label = str(K.APPOINTMENTS_REASON),
        error = if (state.reasonMissing) str(K.COMMON_REASON_REQUIRED) else null,
        modifier = Modifier.testTag("$tag-reason"), required = true,
    )
    OmniButton(str(vm.mode.button), onClick = vm::openConfirm, modifier = Modifier.testTag(vm.mode.openTag))
}

/** The hand-off's first step: the enabled trainers other than the current one, as radio chips. */
@Composable
private fun Trainers(vm: MoveViewModel, state: MoveState, scope: CoroutineScope) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        RequiredLabel(str(K.HANDOFF_CHOOSE), required = true, modifier = Modifier.testTag("handoff-choose"), style = LocalTextStyle.current)
        // A failed trainers read says so and can be tried again; the appointment itself is already on show.
        val failed = state.loadError
        if (!state.trainersLoaded && failed != null) {
            Banner(resolveError(failed, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("handoff-error"))
            OmniButton(str(K.COMMON_RETRY), onClick = { scope.launch { vm.load() } }, modifier = Modifier.testTag("handoff-retry"))
        }
        ProviderChips(state.trainers, state.target?.id, onPick = { scope.launch { vm.pickTrainer(it) } }, tagPrefix = "trainer")
        if (state.targetMissing) Text(str(K.REASSIGN_PICK_REQUIRED), color = c.danger, modifier = Modifier.testTag("handoff-trainer-required"))
        if (state.trainersLoaded && state.trainers.isEmpty()) MutedText(str(K.HANDOFF_NONE), Modifier.testTag("handoff-none"))
    }
}

@Composable
private fun Windows(vm: MoveViewModel, state: MoveState, step: MoveStep, scope: CoroutineScope) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val error = state.error?.let { resolveError(it, ctx) }
    val tag = vm.mode.tag
    val handoff = vm.mode == MoveMode.Handoff
    when (step) {
        MoveStep.Summary -> OmniDialog(title = str(vm.mode.title), onDismiss = vm::dismissConfirm, canDismiss = { !vm.state.value.busy }, testTag = "$tag-dialog") {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                error?.let { Banner(it, tone = BannerTone.Danger, modifier = Modifier.testTag("$tag-dialog-error")) }
                val appt = state.appt
                val chosen = state.chosen
                if (appt != null && chosen != null) {
                    val type = typeName(ctx.lang, appt.type.name_he, appt.type.name_en)
                    val day = dateText(JerusalemTime.localDate(chosen.starts_at))
                    val time = isolate(JerusalemTime.formatTime(chosen.starts_at))
                    val summary = if (handoff) {
                        str(
                            K.HANDOFF_SUMMARY,
                            "type" to type,
                            "name" to appt.member.display_name.orEmpty(),
                            "trainer" to state.target?.display_name.orEmpty(),
                            "day" to day,
                            "time" to time,
                        )
                    } else {
                        str(K.APPOINTMENTS_MOVE_SUMMARY, "type" to type, "name" to appt.member.display_name.orEmpty(), "day" to day, "time" to time)
                    }
                    Text(summary, color = c.text, modifier = Modifier.testTag("$tag-summary"))
                    if (handoff) MutedText(str(K.HANDOFF_NOTIFY))
                }
                OmniButton(
                    str(if (handoff) K.HANDOFF_CONFIRM else K.APPOINTMENTS_MOVE_CONFIRM),
                    onClick = { scope.launch(start = CoroutineStart.UNDISPATCHED) { vm.confirm() } }, busy = state.busy, modifier = Modifier.testTag("$tag-confirm"),
                )
            }
        }

        is MoveStep.Overlap -> OmniDialog(title = str(K.APPOINTMENTS_OVERLAP_TITLE), onDismiss = vm::dismissConfirm, canDismiss = { !vm.state.value.busy }, testTag = "$tag-overlap-dialog") {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                error?.let { Banner(it, tone = BannerTone.Danger, modifier = Modifier.testTag("$tag-overlap-error")) }
                Text(str(K.APPOINTMENTS_OVERLAP_BODY), color = c.text)
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    for (x in step.conflicts) {
                        Text(
                            dateText(JerusalemTime.localDate(x.starts_at)) + " " + isolate(JerusalemTime.formatRange(x.starts_at, x.ends_at)),
                            color = c.text,
                            modifier = Modifier.testTag("$tag-overlap-conflict"),
                        )
                    }
                }
                OmniButton(str(if (vm.mode == MoveMode.Handoff) K.HANDOFF_OVERLAP_CONFIRM else K.APPOINTMENTS_OVERLAP_CONFIRM), onClick = { scope.launch(start = CoroutineStart.UNDISPATCHED) { vm.confirmOverlap() } }, busy = state.busy, modifier = Modifier.testTag("$tag-overlap-confirm"))
            }
        }
    }
}
