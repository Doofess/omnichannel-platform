package dev.omni.pilot.accounts

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * The "sign out of all devices" window, a centred pop-up like the unlink window: the question naming the person, a required
 * reason and a danger confirm. [onDone] closes it after the write; [onDismiss] closes it without. A missing reason shows
 * under the field; any other failure shows as a banner and keeps the window. The write runs in [work], the host's scope:
 * closing the window on `done` must not cancel what follows the write (live check 2026-11-08).
 * Tags: `revoke-dialog`, `revoke-error`, `revoke-reason`, `revoke-confirm`.
 */
@Composable
fun SessionsRevokeDialog(model: SessionsRevokeModel, work: CoroutineScope, onDone: () -> Unit, onDismiss: () -> Unit) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val s by model.state.collectAsState()
    LaunchedEffect(s.done) { if (s.done) onDone() }
    val reasonMissing = s.error == K.COMMON_REASON_REQUIRED
    OmniDialog(title = str(K.SESSIONS_REVOKE_TITLE), onDismiss = onDismiss, dismissEnabled = !s.busy, canDismiss = { !model.state.value.busy }, testTag = "revoke-dialog") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            s.error?.takeIf { !reasonMissing }?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("revoke-error")) }
            Text(str(K.SESSIONS_REVOKE_CONFIRM, "name" to model.name), color = c.text)
            OmniTextField(
                value = s.reason,
                onValueChange = model::setReason,
                label = str(K.STAFF_REASON),
                error = if (reasonMissing) str(K.COMMON_REASON_REQUIRED) else null,
                multiline = true, maxLength = 200,
                modifier = Modifier.testTag("revoke-reason"), required = true,
            )
            OmniButton(
                str(K.SESSIONS_REVOKE),
                onClick = { work.launch { model.confirm() } },
                variant = ButtonVariant.Danger, busy = s.busy,
                modifier = Modifier.testTag("revoke-confirm"),
            )
        }
    }
}
