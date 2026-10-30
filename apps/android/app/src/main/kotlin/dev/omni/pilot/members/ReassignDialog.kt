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
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.launch

/**
 * The change-trainer window (port of `ReassignSheet.tsx`, a centred pop-up, D124, D244). [onDone] closes it after the
 * change; [onDismiss] closes it without. Tags: `reassign-dialog`, `reassign-error`, `trainer-<id>`, `reassign-pick-error`,
 * `reassign-none`, `reassign-reason`, `reassign-couple-note`, `reassign-confirm`.
 */
@Composable
fun ReassignDialog(model: ReassignModel, member: Member, onDone: () -> Unit, onDismiss: () -> Unit) {
    AssignDialog(
        model = model,
        choices = model.trainers,
        prefix = "reassign",
        chipPrefix = "trainer",
        title = K.REASSIGN_ACTION,
        choose = K.REASSIGN_CHOOSE,
        pickRequired = K.REASSIGN_PICK_REQUIRED,
        none = K.REASSIGN_NONE,
        confirm = K.REASSIGN_CONFIRM,
        onDone = onDone,
        onDismiss = onDismiss,
    ) {
        MutedText(str(K.REASSIGN_NOTE_OLD))
        MutedText(str(K.REASSIGN_NOTE_STANDING))
        if (member.couple_id != null) MutedText(str(K.REASSIGN_NOTE_COUPLE), Modifier.testTag("reassign-couple-note"))
    }
}

/** The pick-and-reason window both assignment dialogs share; [notes] go between the reason field and the button. */
@Composable
internal fun AssignDialog(
    model: AssignModel,
    choices: List<Provider>,
    prefix: String,
    chipPrefix: String,
    title: String,
    choose: String,
    pickRequired: String,
    none: String,
    confirm: String,
    onDone: () -> Unit,
    onDismiss: () -> Unit,
    notes: @Composable () -> Unit = {},
) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val s by model.state.collectAsState()
    val scope = rememberCoroutineScope()
    val reasonFocus = remember { FocusRequester() }
    LaunchedEffect(s.focusTick) {
        if (s.focusTick > 0 && s.reasonError) runCatching { reasonFocus.requestFocus() }
    }
    OmniDialog(title = str(title), onDismiss = onDismiss, testTag = "$prefix-dialog") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            s.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("$prefix-error")) }
            Text(str(choose), color = c.text)
            ProviderChips(choices, s.picked, model::pick, chipPrefix)
            if (s.pickError) Text(str(pickRequired), color = c.danger, modifier = Modifier.testTag("$prefix-pick-error"))
            if (choices.isEmpty()) MutedText(str(none), Modifier.testTag("$prefix-none"))
            OmniTextField(
                value = s.reason,
                onValueChange = model::setReason,
                label = str(K.APPOINTMENTS_REASON),
                error = if (s.reasonError) str(K.COMMON_REASON_REQUIRED) else null,
                modifier = Modifier.focusRequester(reasonFocus).testTag("$prefix-reason"),
            )
            notes()
            OmniButton(
                str(confirm),
                onClick = { scope.launch { if (model.confirm() != null) onDone() } },
                busy = s.busy, modifier = Modifier.testTag("$prefix-confirm"),
            )
        }
    }
}
