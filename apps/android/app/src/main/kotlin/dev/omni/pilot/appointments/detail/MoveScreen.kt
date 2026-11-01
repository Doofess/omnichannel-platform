package dev.omni.pilot.appointments.detail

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
import dev.omni.pilot.appointments.TimeChips
import dev.omni.pilot.appointments.WeekStrip
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.calendar.PeriodHeader
import dev.omni.pilot.calendar.dateText
import dev.omni.pilot.calendar.weekTitle
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

private val LRI = 0x2066.toChar().toString()
private val PDI = 0x2069.toChar().toString()

/**
 * Moves an appointment to another time with the same provider, type and length (port of `MoveForm.tsx`): a week strip, the
 * offered times, a required reason, then a centred confirm window that becomes the overlap window when the server asks.
 * [onDone] runs once after the move. Tags: `move`, `move-gone`, `move-error`, `week-header`, `move-time-required`,
 * `move-reason`, `move-open`, `move-dialog`, `move-confirm`, `move-overlap-dialog`, `move-overlap-confirm`.
 */
@Composable
fun MoveScreen(vm: MoveViewModel, onDone: () -> Unit, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val state by vm.state.collectAsState()
    val ctx = LocalStrings.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(vm) { vm.load() }
    LaunchedEffect(state.done) { if (state.done != null) onDone() }

    Screen(title = str(K.APPOINTMENTS_MOVE_ACTION), modifier = modifier.testTag("move")) {
        OmniButton(str(K.COMMON_BACK), onClick = onBack, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("move-back"))
        when {
            state.gone -> Text(str(K.INBOX_GONE), color = LocalOmniColors.current.text, modifier = Modifier.testTag("move-gone"))
            state.appt == null -> state.loadError?.let {
                Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("move-error"))
                OmniButton(str(K.COMMON_RETRY), onClick = { scope.launch { vm.load() } }, modifier = Modifier.testTag("move-retry"))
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
    if (state.confirm == null) {
        state.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("move-error")) }
    }
    val shown = state.shown
    if (shown != null && state.timesLoaded) {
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
            val starts = state.day?.let { state.starts[it] }.orEmpty()
            if (starts.isEmpty()) {
                MutedText(str(K.APPOINTMENTS_NO_TIMES), Modifier.testTag("move-no-times"))
            } else {
                MutedText(str(K.APPOINTMENTS_CHOOSE_TIME))
                TimeChips(starts, state.chosen?.starts_at, onSelect = vm::choose, showDraft = true)
            }
        }
    }
    if (state.timeMissing) Text(str(K.APPOINTMENTS_TIME_REQUIRED), color = c.danger, modifier = Modifier.testTag("move-time-required"))
    OmniTextField(
        value = state.reason,
        onValueChange = vm::setReason,
        label = str(K.APPOINTMENTS_REASON),
        error = if (state.reasonMissing) str(K.COMMON_REASON_REQUIRED) else null,
        modifier = Modifier.testTag("move-reason"),
    )
    OmniButton(str(K.APPOINTMENTS_MOVE_ACTION), onClick = vm::openConfirm, modifier = Modifier.testTag("move-open"))
}

@Composable
private fun Windows(vm: MoveViewModel, state: MoveState, step: MoveStep, scope: CoroutineScope) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val error = state.error?.let { resolveError(it, ctx) }
    when (step) {
        MoveStep.Summary -> OmniDialog(title = str(K.APPOINTMENTS_MOVE_ACTION), onDismiss = vm::dismissConfirm, testTag = "move-dialog") {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                error?.let { Banner(it, tone = BannerTone.Danger, modifier = Modifier.testTag("move-dialog-error")) }
                val appt = state.appt
                val chosen = state.chosen
                if (appt != null && chosen != null) {
                    val type = if (ctx.lang == Lang.en) appt.type.name_en ?: appt.type.name_he else appt.type.name_he
                    Text(
                        str(
                            K.APPOINTMENTS_MOVE_SUMMARY,
                            "type" to type,
                            "name" to appt.member.display_name.orEmpty(),
                            "day" to dateText(JerusalemTime.localDate(chosen.starts_at)),
                            "time" to LRI + JerusalemTime.formatTime(chosen.starts_at) + PDI,
                        ),
                        color = c.text,
                        modifier = Modifier.testTag("move-summary"),
                    )
                }
                OmniButton(str(K.APPOINTMENTS_MOVE_CONFIRM), onClick = { scope.launch { vm.confirm() } }, busy = state.busy, modifier = Modifier.testTag("move-confirm"))
            }
        }

        is MoveStep.Overlap -> OmniDialog(title = str(K.APPOINTMENTS_OVERLAP_TITLE), onDismiss = vm::dismissConfirm, testTag = "move-overlap-dialog") {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                error?.let { Banner(it, tone = BannerTone.Danger, modifier = Modifier.testTag("move-overlap-error")) }
                Text(str(K.APPOINTMENTS_OVERLAP_BODY), color = c.text)
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    for (x in step.conflicts) {
                        Text(
                            dateText(JerusalemTime.localDate(x.starts_at)) + " " + LRI + JerusalemTime.formatRange(x.starts_at, x.ends_at) + PDI,
                            color = c.text,
                            modifier = Modifier.testTag("move-overlap-conflict"),
                        )
                    }
                }
                OmniButton(str(K.APPOINTMENTS_OVERLAP_CONFIRM), onClick = { scope.launch { vm.confirmOverlap() } }, busy = state.busy, modifier = Modifier.testTag("move-overlap-confirm"))
            }
        }
    }
}
