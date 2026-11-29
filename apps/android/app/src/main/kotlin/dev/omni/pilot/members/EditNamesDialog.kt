package dev.omni.pilot.members

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.NameFields
import dev.omni.pilot.ui.NameRule
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.glass.OmniDialog

/**
 * The details window (L16, D467; a centred pop-up like the client-number window): the first and last name in Hebrew and in English, gender and
 * birth date, then Confirm. No email and no home address.
 * [onDone] closes it after the write; [onDismiss] closes it without.
 * Tags: `edit-names-dialog`, `edit-names-error`, `edit-names-first-he`, `edit-names-last-he`, `edit-names-first-en`, `edit-names-last-en`, `names-missing`, `names-hint`, `edit-details-gender-<value>`, `edit-details-birth-date`, `details-started-on` (staff only), `edit-names-confirm`.
 */
@Composable
fun EditNamesDialog(model: EditNamesModel, onDone: () -> Unit, onDismiss: () -> Unit) {
    val ctx = LocalStrings.current
    val s by model.state.collectAsState()
    val done by model.done.collectAsState()
    LaunchedEffect(done) { if (done) onDone() }
    OmniDialog(
        title = str(K.DETAILS_EDIT_TITLE, "name" to model.displayName), onDismiss = onDismiss, dismissEnabled = !s.busy,
        canDismiss = { !model.state.value.busy }, testTag = "edit-names-dialog",
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            s.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("edit-names-error")) }
            NameFields(
                prefix = "edit-names", draft = s.names, errors = { s.nameErrors[it] }, missing = s.missing,
                onChange = model::setName, rule = NameRule.OneOf,
            )
            GenderBirthFields(
                prefix = "edit-details", gender = s.gender, birthDate = s.birthDate, birthError = s.birthError,
                onGender = model::setGender, onBirthDate = model::setBirthDate, enabled = !s.busy,
                startedOn = if (model.isStaff) s.startedOn else null, startedError = s.startedError, onStartedOn = model::setStartedOn,
            )
            OmniButton(str(K.STAFF_CONFIRM), onClick = model::submit, busy = s.busy, modifier = Modifier.testTag("edit-names-confirm"))
        }
    }
}
