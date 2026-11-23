package dev.omni.pilot.appointments.detail

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.AppointmentProviderKind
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

/**
 * The cancel window (port of `CancelSheet.tsx`, as a centred pop-up, D236): a required reason, the "return the workout"
 * switch (on by default) only for a funded workout or a funded counselling meeting, and a danger button that is the
 * confirmation. Tags: `cancel-dialog`, `cancel-error`, `cancel-reason`, `cancel-return-credit`, `cancel-ask-no-charge` (with its help line), `cancel-confirm`.
 */
@Composable
fun CancelDialog(
    appt: Appointment,
    noChargeCancel: Boolean,
    form: CancelForm,
    onReason: (String) -> Unit,
    onReturnCredit: (Boolean) -> Unit,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
    askNoChargeOffered: Boolean = false,
    onAskNoCharge: (Boolean) -> Unit = {},
) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    OmniDialog(title = str(K.APPOINTMENTS_CANCEL_ACTION), onDismiss = onDismiss, testTag = "cancel-dialog") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            form.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("cancel-error")) }
            OmniTextField(
                value = form.reason,
                onValueChange = onReason,
                label = str(K.APPOINTMENTS_REASON),
                error = if (form.reasonMissing) str(K.COMMON_REASON_REQUIRED) else null,
                modifier = Modifier.testTag("cancel-reason"), required = true,
            )
            if (appt.canReturnCredit(noChargeCancel)) {
                val label = str(if (appt.provider.kind == AppointmentProviderKind.CONSULTANT) K.APPOINTMENTS_RETURN_COUNSELLING else K.APPOINTMENTS_RETURN_CREDIT)
                Row(
                    Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp)
                        .toggleable(value = form.returnCredit, role = Role.Switch, onValueChange = onReturnCredit)
                        .testTag("cancel-return-credit"),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(label, color = c.text, modifier = Modifier.weight(1f))
                    Switch(
                        checked = form.returnCredit,
                        onCheckedChange = null,
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = c.onAccent, checkedTrackColor = c.accent,
                            uncheckedThumbColor = c.muted, uncheckedTrackColor = c.bg, uncheckedBorderColor = c.border,
                        ),
                    )
                }
            }
            if (askNoChargeOffered) {
                Row(
                    Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp)
                        .toggleable(value = form.askNoCharge, role = Role.Switch, onValueChange = onAskNoCharge)
                        .testTag("cancel-ask-no-charge"),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(str(K.APPOINTMENTS_ASK_NO_CHARGE), color = c.text, modifier = Modifier.weight(1f))
                    Switch(
                        checked = form.askNoCharge,
                        onCheckedChange = null,
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = c.onAccent, checkedTrackColor = c.accent,
                            uncheckedThumbColor = c.muted, uncheckedTrackColor = c.bg, uncheckedBorderColor = c.border,
                        ),
                    )
                }
                MutedText(str(K.APPOINTMENTS_ASK_NO_CHARGE_HELP), Modifier.testTag("cancel-ask-no-charge-help"))
            }
            OmniButton(
                str(K.APPOINTMENTS_CANCEL_CONFIRM), onClick = onConfirm, variant = ButtonVariant.Danger,
                busy = form.busy, modifier = Modifier.testTag("cancel-confirm"),
            )
        }
    }
}
