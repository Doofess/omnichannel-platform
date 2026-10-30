package dev.omni.pilot.members

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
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
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.launch

/**
 * The extend-expiry window for a manager (port of `ExtendExpirySheet.tsx`, a centred pop-up, D244, D222): a new date after
 * the current expiry or none, and a required reason. Tags: `extend-dialog`, `extend-error`, `extend-date`, its steps,
 * `extend-no-expiry`, `extend-date-error`, `extend-reason`, `extend-confirm`.
 */
@Composable
fun ExtendExpiryDialog(model: ExtendExpiryModel, onDone: () -> Unit, onDismiss: () -> Unit) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val s by model.state.collectAsState()
    val scope = rememberCoroutineScope()
    val reasonFocus = remember { FocusRequester() }
    LaunchedEffect(s.focusTick) {
        if (s.focusTick > 0 && s.reasonError) runCatching { reasonFocus.requestFocus() }
    }
    OmniDialog(title = str(K.PACKAGES_EXTEND), onDismiss = onDismiss, testTag = "extend-dialog") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            s.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("extend-error")) }
            ExpiryField(value = s.date, none = s.none, onStep = model::stepExpiry, onNone = model::setNone, prefix = "extend")
            if (s.dateError) Text(str(K.EXTEND_DATE_INVALID), color = c.danger, modifier = Modifier.testTag("extend-date-error"))
            OmniTextField(
                value = s.reason,
                onValueChange = model::setReason,
                label = str(K.APPOINTMENTS_REASON),
                error = if (s.reasonError) str(K.COMMON_REASON_REQUIRED) else null,
                modifier = Modifier.focusRequester(reasonFocus).testTag("extend-reason"),
            )
            OmniButton(
                str(K.EXTEND_CONFIRM),
                onClick = { scope.launch { if (model.confirm()) onDone() } },
                busy = s.busy, modifier = Modifier.testTag("extend-confirm"),
            )
        }
    }
}
