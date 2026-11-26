package dev.omni.pilot.staff

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * The question Save asks when a signed-in person's number changed (S07, D513): the title with the person's name, what the change does,
 * the tick "ID checked in person" and a confirm that stays off until the tick is on. The tick starts off every time the question opens.
 * [onConfirm] sends the save with `id_checked` true; [onDismiss] (Back, the cross, outside) closes the question and sends nothing.
 * Tags: `phone-change-dialog`, `phone-change-id-checked`, `phone-change-confirm`.
 */
@Composable
internal fun PhoneChangeDialog(name: String, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    val c = LocalOmniColors.current
    var ticked by remember { mutableStateOf(false) }
    OmniDialog(title = str(K.RECOVERY_TITLE, "name" to name), onDismiss = onDismiss, testTag = "phone-change-dialog") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(str(K.RECOVERY_BODY), color = c.text)
            Row(
                Modifier.fillMaxWidth().heightIn(min = 48.dp)
                    .toggleable(value = ticked, role = Role.Checkbox, onValueChange = { ticked = it })
                    .testTag("phone-change-id-checked"),
                horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically,
            ) {
                // The row carries the toggle, so the box itself takes no taps and the whole line is the target.
                Checkbox(checked = ticked, onCheckedChange = null)
                Text(str(K.RECOVERY_ID_CHECKED), color = c.text, modifier = Modifier.weight(1f))
            }
            OmniButton(
                str(K.PHONE_CHANGE_NUMBER), onClick = onConfirm, enabled = ticked, variant = ButtonVariant.Primary,
                modifier = Modifier.fillMaxWidth().testTag("phone-change-confirm"),
            )
        }
    }
}
