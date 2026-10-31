package dev.omni.pilot.members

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
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * The question before a desk answer or a withdraw (port of the desktop `RequestDialog`, D278), a centred pop-up. The title
 * and the confirm button carry the label of the button that opened it; the body names both members. The confirm is a
 * danger button only for a withdraw. Back closes it and sends nothing. [onDone] closes it after the write; [onDismiss]
 * closes it without. Tags: `request-dialog`, `request-error`, `request-summary`, `request-confirm`, `request-back`.
 */
@Composable
fun RequestAnswerDialog(model: RequestAnswerModel, member: Member, onDone: () -> Unit, onDismiss: () -> Unit) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val s by model.state.collectAsState()
    val done by model.done.collectAsState()
    LaunchedEffect(done) { if (done) onDone() }
    val request = model.shown ?: return
    val action = model.action
    val label = when (action) {
        is RequestAction.Desk -> str(if (action.answer == "confirm") K.PARTNER_DESK_CONFIRM else K.PARTNER_DESK_DECLINE, "name" to action.name)
        RequestAction.Withdraw -> str(K.PARTNER_WITHDRAW)
    }
    OmniDialog(title = label, onDismiss = onDismiss, dismissEnabled = !s.busy, canDismiss = { !model.state.value.busy }, testTag = "request-dialog") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            s.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("request-error")) }
            Text(
                str(K.PARTNER_SUMMARY, "a" to member.display_name, "b" to request.other_display_name), color = c.text,
                modifier = Modifier.testTag("request-summary"),
            )
            OmniButton(
                label,
                onClick = model::submit,
                variant = if (action is RequestAction.Withdraw) ButtonVariant.Danger else ButtonVariant.Primary,
                busy = s.busy, enabled = !s.closed && model.request != null, modifier = Modifier.testTag("request-confirm"),
            )
            OmniButton(str(K.COMMON_BACK), onClick = onDismiss, variant = ButtonVariant.Quiet, enabled = !s.busy, modifier = Modifier.testTag("request-back"))
        }
    }
}
