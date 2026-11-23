package dev.omni.pilot.accounts

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.KeyboardType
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
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * The number-change window, a centred pop-up: what the change does, the new number (left to right, phone keyboard, starting
 * with `+972`), the ID-check tick, a reason and the confirm, which stays off until the tick and the reason are in. [onDone]
 * closes it after the write; [onDismiss] closes it without. A refusal such as `PHONE_ALREADY_BOUND` shows as a banner and keeps
 * the window. The write runs in [work], the host's scope: closing the window on `done` must not cancel the read that follows
 * the write (live check 2026-11-08).
 * Tags: `recovery-dialog`, `recovery-error`, `recovery-phone`, `recovery-id-checked`, `recovery-reason`, `recovery-confirm`.
 */
@Composable
fun RecoveryDialog(model: RecoveryModel, work: CoroutineScope, onDone: () -> Unit, onDismiss: () -> Unit) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val s by model.state.collectAsState()
    LaunchedEffect(s.done) { if (s.done) onDone() }
    OmniDialog(
        title = str(K.RECOVERY_TITLE, "name" to model.name), onDismiss = onDismiss,
        dismissEnabled = !s.busy, canDismiss = { !model.state.value.busy }, testTag = "recovery-dialog",
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            s.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("recovery-error")) }
            Text(str(K.RECOVERY_BODY), color = c.text)
            OmniTextField(
                value = s.phone,
                onValueChange = model::setPhone,
                label = str(K.RECOVERY_NEW_PHONE),
                keyboard = KeyboardType.Phone, ltr = true,
                error = s.phoneError?.let { resolveError(it, ctx) },
                modifier = Modifier.testTag("recovery-phone"), required = true,
            )
            Row(
                Modifier.fillMaxWidth().heightIn(min = 48.dp)
                    .toggleable(value = s.idChecked, role = Role.Checkbox, onValueChange = model::setIdChecked)
                    .testTag("recovery-id-checked"),
                horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically,
            ) {
                // The row carries the toggle, so the box itself takes no taps and the whole line is the target.
                Checkbox(checked = s.idChecked, onCheckedChange = null)
                Text(str(K.RECOVERY_ID_CHECKED), color = c.text, modifier = Modifier.weight(1f))
            }
            OmniTextField(
                value = s.reason,
                onValueChange = model::setReason,
                label = str(K.STAFF_REASON),
                multiline = true, maxLength = 200,
                modifier = Modifier.testTag("recovery-reason"), required = true,
            )
            OmniButton(
                str(K.PHONE_CHANGE_NUMBER),
                onClick = { work.launch { model.confirm() } },
                enabled = model.canConfirm, busy = s.busy,
                modifier = Modifier.testTag("recovery-confirm"),
            )
        }
    }
}
