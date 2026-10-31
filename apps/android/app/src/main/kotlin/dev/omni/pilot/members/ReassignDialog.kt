package dev.omni.pilot.members

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.MutedText

private val REASSIGN_TEXT = AssignText(
    prefix = "reassign",
    chipPrefix = "trainer",
    title = K.REASSIGN_ACTION,
    choose = K.REASSIGN_CHOOSE,
    pickRequired = K.REASSIGN_PICK_REQUIRED,
    none = K.REASSIGN_NONE,
    confirm = K.REASSIGN_CONFIRM,
)

/**
 * The change-trainer window (port of `ReassignSheet.tsx`, a centred pop-up, D124, D244). [onDone] closes it after the
 * change; [onDismiss] closes it without. A press with something missing focuses the first field in error (the pick, then the
 * reason). When the providers could not be read it shows the error and Retry only.
 * Tags: `reassign-dialog`, `reassign-error`, `reassign-retry`, `trainer-<id>`, `reassign-pick-error`,
 * `reassign-none`, `reassign-reason`, `reassign-couple-note`, `reassign-confirm`.
 */
@Composable
fun ReassignDialog(model: ReassignModel, member: Member, onDone: () -> Unit, onDismiss: () -> Unit) {
    AssignDialog(model, REASSIGN_TEXT, onDone, onDismiss) {
        MutedText(str(K.REASSIGN_NOTE_OLD))
        MutedText(str(K.REASSIGN_NOTE_STANDING))
        if (member.couple_id != null) MutedText(str(K.REASSIGN_NOTE_COUPLE), Modifier.testTag("reassign-couple-note"))
    }
}
