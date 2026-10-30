package dev.omni.pilot.members

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.launch

/**
 * The stop window (port of `StopSeriesSheet`, a centred pop-up, D277): what happens to the booked sessions, a reason (a
 * manager must give one) and a danger confirm. After the write it shows how many sessions were cancelled and a done button.
 * A manager sees the reason hint, in the viewer's own form. [onDone] and [onDismiss] close it.
 * Tags: `stop-dialog`, `stop-error`, `stop-booked-keep`, `stop-booked-cancel`, `stop-reason`, `stop-confirm`, `stop-summary`,
 * `stop-done`.
 */
@Composable
fun StopSeriesDialog(model: StopSeriesModel, onDone: () -> Unit, onDismiss: () -> Unit) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val s by model.state.collectAsState()
    val scope = rememberCoroutineScope()
    val reasonFocus = remember { FocusRequester() }
    LaunchedEffect(s.focusTick) {
        if (s.focusTick > 0 && s.reasonError) runCatching { reasonFocus.requestFocus() }
    }
    OmniDialog(title = str(K.STANDING_STOP_TITLE), onDismiss = onDismiss, testTag = "stop-dialog") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            val result = s.result
            if (result != null) {
                Text(Standing.cancelledLine(result, ctx), color = c.text, modifier = Modifier.testTag("stop-summary"))
                OmniButton(str(K.STANDING_DONE), onClick = onDone, modifier = Modifier.testTag("stop-done"))
            } else {
                s.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("stop-error")) }
                BookedChoice(s.booked, model::setBooked, "stop-booked")
                OmniTextField(
                    value = s.reason,
                    onValueChange = model::setReason,
                    label = str(K.APPOINTMENTS_REASON),
                    error = if (s.reasonError) str(K.COMMON_REASON_REQUIRED) else null,
                    modifier = Modifier.focusRequester(reasonFocus).testTag("stop-reason"),
                )
                if (model.manager) MutedText(str(K.STANDING_MANAGER_REASON), Modifier.testTag("stop-manager-hint"))
                OmniButton(
                    str(K.STANDING_STOP_CONFIRM),
                    onClick = { scope.launch { model.confirm() } },
                    variant = ButtonVariant.Danger, busy = s.busy, modifier = Modifier.testTag("stop-confirm"),
                )
            }
        }
    }
}
