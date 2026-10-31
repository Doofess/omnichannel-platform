package dev.omni.pilot.members

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.foundation.focusable
import androidx.compose.runtime.rememberCoroutineScope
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
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.launch

/**
 * The change-trainer window (port of `ReassignSheet.tsx`, a centred pop-up, D124, D244). [onDone] closes it after the
 * change; [onDismiss] closes it without. A press with something missing focuses the first field in error (the pick, then the
 * reason). When the providers could not be read it shows the error and Retry only.
 * Tags: `reassign-dialog`, `reassign-error`, `reassign-retry`, `trainer-<id>`, `reassign-pick-error`,
 * `reassign-none`, `reassign-reason`, `reassign-couple-note`, `reassign-confirm`.
 */
@Composable
fun ReassignDialog(model: ReassignModel, member: Member, onDone: () -> Unit, onDismiss: () -> Unit) {
    AssignDialog(
        model = model,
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
    val done by model.done.collectAsState()
    LaunchedEffect(done) { if (done) onDone() }
    val scope = rememberCoroutineScope()
    val pickAt = rememberFieldTarget()
    val reasonAt = rememberFieldTarget()
    // The first field in error, in the order it shows: the pick, then the reason.
    LaunchedEffect(s.focusTick) {
        if (s.focusTick > 0) {
            when {
                s.pickError -> pickAt.reveal(focusIt = true)
                s.reasonError -> reasonAt.reveal(focusIt = true)
            }
        }
    }
    OmniDialog(title = str(title), onDismiss = onDismiss, dismissEnabled = !s.busy, canDismiss = { !model.state.value.busy }, testTag = "$prefix-dialog") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            s.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("$prefix-error")) }
            if (s.readFailed) {
                // The providers could not be read: the error and another try, not an empty list and its "none" line.
                OmniButton(
                    str(K.COMMON_RETRY), onClick = { scope.launch { model.retryProviders() } },
                    modifier = Modifier.testTag("$prefix-retry"),
                )
                return@Column
            }
            val choices = model.choices
            Text(str(choose), color = c.text)
            ProviderChips(choices, s.picked, model::pick, chipPrefix)
            if (s.pickError) {
                Text(
                    str(pickRequired), color = c.danger,
                    modifier = Modifier.fieldTarget(pickAt, focusable = true).focusable().testTag("$prefix-pick-error"),
                )
            }
            if (choices.isEmpty()) MutedText(str(none), Modifier.testTag("$prefix-none"))
            OmniTextField(
                value = s.reason,
                onValueChange = model::setReason,
                label = str(K.APPOINTMENTS_REASON),
                error = if (s.reasonError) str(K.COMMON_REASON_REQUIRED) else null,
                multiline = true, maxLength = 500,
                modifier = Modifier.fieldTarget(reasonAt, focusable = true).testTag("$prefix-reason"),
            )
            notes()
            OmniButton(
                str(confirm),
                onClick = model::submit,
                busy = s.busy, modifier = Modifier.testTag("$prefix-confirm"),
            )
        }
    }
}
