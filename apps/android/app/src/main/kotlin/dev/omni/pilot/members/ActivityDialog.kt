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
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.fieldTarget
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.rememberFieldTarget
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * The activity window (plan 38, D098; port of `ActivityDialog.tsx`, a centred pop-up): the title and the text name the
 * direction the window was opened for ([ActivityModel.activating], never the member's state now, which a reload can change),
 * and a required reason. One step. [onDone] closes it after the write; [onDismiss] closes it without.
 * Tags: `activity-dialog`, `activity-error`, `activity-body`, `activity-reason`, `activity-confirm`.
 */
@Composable
fun ActivityDialog(model: ActivityModel, member: Member, onDone: () -> Unit, onDismiss: () -> Unit) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val s by model.state.collectAsState()
    val done by model.done.collectAsState()
    val reasonAt = rememberFieldTarget()
    val bannerAt = rememberFieldTarget()
    LaunchedEffect(done) { if (done) onDone() }
    LaunchedEffect(s.focusTick) { if (s.focusTick > 0 && s.reasonError) reasonAt.reveal(focusIt = true) }
    LaunchedEffect(s.error) { if (s.error != null) bannerAt.reveal() }
    val title = if (model.activating) K.MEMBER_ADMIN_ACTIVATE_TITLE else K.MEMBER_ADMIN_DEACTIVATE_TITLE
    OmniDialog(
        title = str(title, "name" to member.display_name), onDismiss = onDismiss, dismissEnabled = !s.busy,
        canDismiss = { !model.state.value.busy }, testTag = "activity-dialog",
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            s.error?.let {
                Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.fieldTarget(bannerAt).testTag("activity-error"))
            }
            Text(
                str(if (model.activating) K.MEMBER_ADMIN_ACTIVATE_BODY else K.MEMBER_ADMIN_DEACTIVATE_BODY),
                color = c.text, modifier = Modifier.testTag("activity-body"),
            )
            OmniTextField(
                value = s.reason,
                onValueChange = model::setReason,
                label = str(K.STAFF_REASON),
                error = if (s.reasonError) str(K.COMMON_REASON_REQUIRED) else null,
                multiline = true, maxLength = 500,
                modifier = Modifier.fieldTarget(reasonAt, focusable = true).testTag("activity-reason"), required = true,
            )
            OmniButton(str(K.STAFF_CONFIRM), onClick = model::submit, busy = s.busy, modifier = Modifier.testTag("activity-confirm"))
        }
    }
}
