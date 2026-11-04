package dev.omni.pilot.branch.edit

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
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
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.launch

/**
 * The manager's hide and show page for a card (port of `VisibilityDialog.tsx`, D207): one switch per thing that can be
 * hidden, a reason of its own, and Apply. A switch on means hidden. [onDone] runs once after every changed row was applied;
 * [onBack] leaves without applying, and is off while a send is out.
 * Tags: `visibility-screen`, `visibility-back`, `visibility-loading`, `visibility-error` (a failed read or apply),
 * `visibility-retry`, `vis-{row}` (`card`, `photo`, `background`, `cert-{id}`) with `vis-{row}-word`, `reason-input`,
 * `visibility-unchanged`, `visibility-apply`.
 */
@Composable
fun VisibilityScreen(model: VisibilityModel, onDone: () -> Unit, onBack: () -> Unit) {
    val state by model.state.collectAsState()
    val scope = rememberCoroutineScope()
    val c = LocalOmniColors.current
    LaunchedEffect(model) { model.load() }
    LaunchedEffect(state.done) { if (state.done) onDone() }
    // Leaving while the calls are out would hide the outcome of the rest; the system back waits, as Back does.
    BackHandler(enabled = state.busy) {}
    val card = state.card
    val title = str(K.VISIBILITY_TITLE) + if (card != null) " · " + card.display_name else ""
    Screen(title = title, modifier = Modifier.testTag("visibility-screen")) {
        OmniButton(str(K.COMMON_BACK), onClick = onBack, variant = ButtonVariant.Secondary, enabled = !state.busy, modifier = Modifier.testTag("visibility-back"))
        if (card == null) {
            val error = state.error
            if (error == null) {
                Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(Modifier.testTag("visibility-loading"))
                }
            } else {
                Banner(resolveError(error, LocalStrings.current), tone = BannerTone.Danger, modifier = Modifier.testTag("visibility-error"))
                OmniButton(str(K.COMMON_RETRY), onClick = { scope.launch { model.load() } }, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("visibility-retry"))
            }
            return@Screen
        }
        MutedText(str(K.VISIBILITY_HIDDEN_NOTE))
        state.error?.let { Banner(resolveError(it, LocalStrings.current), tone = BannerTone.Danger, modifier = Modifier.testTag("visibility-error")) }
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            state.rows.forEachIndexed { index, row ->
                Row(
                    Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp)
                        .toggleable(value = row.wanted, enabled = !state.busy, role = Role.Switch, onValueChange = { model.toggle(index) })
                        .testTag("vis-${row.key}"),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        if (row.certificateId == null) str(row.label) else row.label,
                        color = c.text,
                        modifier = Modifier.weight(1f),
                        style = MaterialTheme.typography.bodyLarge,
                    )
                    Text(
                        str(if (row.wanted) K.VISIBILITY_HIDDEN else K.VISIBILITY_SHOWN),
                        color = c.muted,
                        modifier = Modifier.testTag("vis-${row.key}-word"),
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    Switch(
                        checked = row.wanted,
                        onCheckedChange = null,
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = c.onAccent, checkedTrackColor = c.accent,
                            uncheckedThumbColor = c.muted, uncheckedTrackColor = c.bg, uncheckedBorderColor = c.border,
                        ),
                    )
                }
            }
        }
        OmniTextField(
            value = state.reason,
            onValueChange = model::reason,
            label = str(K.VISIBILITY_REASON),
            modifier = Modifier.testTag("reason-input"),
            maxLength = REASON_MAX,
            error = if (state.reasonMissing) str(K.COMMON_REASON_REQUIRED) else null,
            enabled = !state.busy,
        )
        if (state.unchanged) {
            Text(str(K.VISIBILITY_UNCHANGED), color = c.danger, modifier = Modifier.testTag("visibility-unchanged"), style = MaterialTheme.typography.bodyMedium)
        }
        OmniButton(str(K.VISIBILITY_APPLY), onClick = model::apply, busy = state.busy, modifier = Modifier.testTag("visibility-apply"))
    }
}
