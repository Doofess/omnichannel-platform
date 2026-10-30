package dev.omni.pilot.members

import androidx.compose.runtime.Composable
import dev.omni.pilot.strings.K

/**
 * The change-consultant window (port of `ConsultantSheet.tsx`, a centred pop-up, D245). Tags: `consultant-dialog`,
 * `consultant-error`, `consultant-<id>`, `consultant-pick-error`, `consultant-none`, `consultant-reason`,
 * `consultant-confirm`.
 */
@Composable
fun ConsultantDialog(model: ConsultantModel, onDone: () -> Unit, onDismiss: () -> Unit) {
    AssignDialog(
        model = model,
        choices = model.consultants,
        prefix = "consultant",
        chipPrefix = "consultant",
        title = K.CONSULTANT_ACTION,
        choose = K.CONSULTANT_CHOOSE,
        pickRequired = K.CONSULTANT_PICK_REQUIRED,
        none = K.CONSULTANT_NONE,
        confirm = K.CONSULTANT_CONFIRM,
        onDone = onDone,
        onDismiss = onDismiss,
    )
}
