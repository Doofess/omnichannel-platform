package dev.omni.pilot.members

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
import dev.omni.pilot.calendar.dateText
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.LocalDate

/**
 * An expiry date as words with week and month steps (no calendar widget). The steps are applied by the model, which keeps
 * the date from going before its minimum. The "no expiry" row hides the date and the steps and toggles from anywhere on
 * the row. Tags: `<prefix>-date`, `<prefix>-week-back`, `-week-fwd`, `-month-back`, `-month-fwd`, `<prefix>-no-expiry`.
 */
@Composable
fun ExpiryField(
    value: LocalDate,
    none: Boolean,
    onStep: (weeks: Long, months: Long) -> Unit,
    onNone: (Boolean) -> Unit,
    prefix: String,
    modifier: Modifier = Modifier,
) {
    val c = LocalOmniColors.current
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        MutedText(str(K.PACKAGES_EXPIRY))
        if (!none) {
            Text(dateText(value), color = c.text, modifier = Modifier.testTag("$prefix-date"))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StepButton(K.PACKAGES_WEEK_BACK, "$prefix-week-back", Modifier.weight(1f)) { onStep(-1, 0) }
                StepButton(K.PACKAGES_WEEK_FWD, "$prefix-week-fwd", Modifier.weight(1f)) { onStep(1, 0) }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StepButton(K.PACKAGES_MONTH_BACK, "$prefix-month-back", Modifier.weight(1f)) { onStep(0, -1) }
                StepButton(K.PACKAGES_MONTH_FWD, "$prefix-month-fwd", Modifier.weight(1f)) { onStep(0, 1) }
            }
        }
        Row(
            Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp)
                .toggleable(value = none, role = Role.Switch, onValueChange = onNone)
                .testTag("$prefix-no-expiry"),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(str(K.PACKAGES_NO_EXPIRY), color = c.text, modifier = Modifier.weight(1f))
            Switch(
                checked = none,
                onCheckedChange = null,
                colors = SwitchDefaults.colors(
                    checkedThumbColor = c.onAccent, checkedTrackColor = c.accent,
                    uncheckedThumbColor = c.muted, uncheckedTrackColor = c.bg, uncheckedBorderColor = c.border,
                ),
            )
        }
    }
}

@Composable
private fun StepButton(key: String, tag: String, modifier: Modifier, onClick: () -> Unit) {
    OmniButton(str(key), onClick = onClick, variant = ButtonVariant.Secondary, modifier = modifier.testTag(tag))
}
