package dev.omni.pilot.members

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import dev.omni.pilot.onboarding.normalizePhone
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.FieldTarget
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.NameFields
import dev.omni.pilot.ui.NamePart
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.fieldTarget
import dev.omni.pilot.ui.formatPhone
import dev.omni.pilot.ui.joinName
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.rememberFieldTarget
import dev.omni.pilot.ui.theme.LocalOmniColors
import dev.omni.pilot.ui.OmniPhoneField
import kotlinx.coroutines.launch

/**
 * A switch row of the Members screen and the register window: the whole row toggles, the switch only shows the state.
 * Same look as the trainer's "all members" switch.
 */
@Composable
internal fun SwitchRow(label: String, checked: Boolean, tag: String, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
    val c = LocalOmniColors.current
    Row(
        Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp)
            .toggleable(value = checked, enabled = enabled, role = Role.Switch, onValueChange = onChange)
            .testTag(tag),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, color = c.text, modifier = Modifier.weight(1f))
        Switch(
            checked = checked,
            onCheckedChange = null,
            enabled = enabled,
            colors = SwitchDefaults.colors(
                checkedThumbColor = c.onAccent, checkedTrackColor = c.accent,
                uncheckedThumbColor = c.text, uncheckedTrackColor = c.surface, uncheckedBorderColor = c.border,
            ),
        )
    }
}

/**
 * The window that registers a member's phone with the client number, and activates the membership when the role may (D094,
 * D286, D345): the form, then the confirmation, then the writes. When the registration is saved but the activation is not,
 * it offers the retry and the member's page. [onDismiss] closes it; the screen closes it when [RegisterMemberModel.open] or
 * [RegisterMemberModel.closed] fires. The close cross is off while a write or the follow-up read is out.
 * Tags: `register-dialog`, `register-error`, `register-name-first-he`, `register-name-last-he`, `register-name-first-en`, `register-name-last-en`, `register-names`, `register-phone`, `register-client`, `register-more-details`, `register-gender-<x>`, `register-birth-date`, `register-email`,
 * `register-activate`, `register-starts-inactive`, `register-open-existing`, `register-existing-not-found`,
 * `register-cancel`, `register-continue`, `register-summary`, `register-back`, `register-confirm`,
 * `register-activation-failed`, `register-retry`, `register-open-member`.
 * A press that found something wrong (Continue, a refused registration, a failed activation) brings the first field in error into view and focuses it, in the
 * order the fields show, then Open existing for a duplicate phone, or the banner when only the banner has the error (constraint 18, issue #213); opening the window reveals nothing.
 * Open existing is a button: on a touch screen it is only brought into view, because Compose gives a button the focus only while a
 * keyboard is in use (the Robolectric tests run that way).
 */
@Composable
fun RegisterMemberDialog(model: RegisterMemberModel, onDismiss: () -> Unit) {
    val ctx = LocalStrings.current
    val s by model.state.collectAsState()
    val scope = rememberCoroutineScope()
    val failed = s.registered != null && s.activationFailed
    val nameAt = remember { NamePart.entries.associateWith { FieldTarget() } }
    val phoneAt = rememberFieldTarget()
    val clientAt = rememberFieldTarget()
    val birthAt = rememberFieldTarget()
    val emailAt = rememberFieldTarget()
    val bannerAt = rememberFieldTarget()
    val existingAt = rememberFieldTarget()
    // A tick the window already holds when it opens is not a press: only a later one reveals.
    val seen = remember { s.focusTick }
    LaunchedEffect(s.focusTick) {
        if (s.focusTick > seen) {
            val part = NamePart.entries.firstOrNull { s.nameErrors[it] != null }
            when {
                part != null -> nameAt.getValue(part).reveal(focusIt = true)
                s.phoneError -> phoneAt.reveal(focusIt = true)
                s.clientNumberError != null -> clientAt.reveal(focusIt = true)
                s.birthError != null -> birthAt.reveal(focusIt = true)
                s.emailError != null -> emailAt.reveal(focusIt = true)
                // A duplicate phone offers the member already registered: that button is the way on, not the banner. It takes the
                // focus only with a keyboard; on touch the reveal is the scroll.
                s.existing -> existingAt.reveal(focusIt = true)
                s.error != null -> bannerAt.reveal()
            }
        }
    }
    OmniDialog(
        title = str(K.MEMBER_ADMIN_REGISTER_TITLE), onDismiss = onDismiss,
        dismissEnabled = !s.busy, canDismiss = { !model.state.value.busy }, testTag = "register-dialog",
        // The buttons stay at the bottom of the window while the fields scroll.
        actions = {
            when {
                failed -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OmniButton(str(K.MEMBER_ADMIN_ACTIVATE_RETRY), onClick = model::retryActivation, busy = s.busy, modifier = Modifier.testTag("register-retry"))
                    OmniButton(str(K.MEMBER_ADMIN_OPEN_MEMBER), onClick = model::openRegistered, variant = ButtonVariant.Secondary, enabled = !s.busy, modifier = Modifier.testTag("register-open-member"))
                    OmniButton(str(K.COMMON_CANCEL), onClick = onDismiss, variant = ButtonVariant.Quiet, enabled = !s.busy, modifier = Modifier.testTag("register-cancel"))
                }
                s.confirming -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OmniButton(str(K.COMMON_BACK), onClick = model::back, variant = ButtonVariant.Secondary, enabled = !s.busy, modifier = Modifier.weight(1f).testTag("register-back"))
                    OmniButton(str(K.STAFF_CONFIRM), onClick = model::confirm, busy = s.busy, modifier = Modifier.weight(1f).testTag("register-confirm"))
                }
                else -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OmniButton(str(K.COMMON_CANCEL), onClick = onDismiss, variant = ButtonVariant.Secondary, modifier = Modifier.weight(1f).testTag("register-cancel"))
                    OmniButton(str(K.COMMON_CONTINUE), onClick = model::next, modifier = Modifier.weight(1f).testTag("register-continue"))
                }
            }
        },
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (failed) Banner(str(K.MEMBER_ADMIN_ACTIVATION_FAILED), tone = BannerTone.Danger, modifier = Modifier.testTag("register-activation-failed"))
            s.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.fieldTarget(bannerAt).testTag("register-error")) }
            when {
                failed -> {}
                s.confirming -> {
                    val active = model.mayActivate && s.activateNow
                    val key = if (active) K.MEMBER_ADMIN_CONFIRM_REGISTER_ACTIVE else K.MEMBER_ADMIN_CONFIRM_REGISTER
                    val phone = normalizePhone(s.phone.trim())?.let(::formatPhone) ?: s.phone
                    Text(
                        str(key, "name" to s.shownName(ctx.lang).ifEmpty { str(K.PERSON_NO_NAME) }, "phone" to phone, "number" to s.clientNumber),
                        color = LocalOmniColors.current.text, modifier = Modifier.testTag("register-summary"),
                    )
                    Text(
                        str(K.NAMES_CONFIRM, "he" to (joinName(s.names.firstHe, s.names.lastHe) ?: str(K.NAMES_NONE)), "en" to (joinName(s.names.firstEn, s.names.lastEn) ?: str(K.NAMES_NONE))),
                        color = LocalOmniColors.current.text, modifier = Modifier.testTag("register-names"),
                    )
                }
                else -> {
                    NameFields("register-name", s.names, { s.nameErrors[it] }, missing = false, onChange = model::setName, hint = false, targets = { nameAt.getValue(it) })
                    OmniPhoneField(
                        value = s.phone, onValueChange = model::setPhone, label = str(K.STAFF_PHONE),
                        error = if (s.phoneError) resolveError("PHONE_INVALID", ctx) else null, modifier = Modifier.fieldTarget(phoneAt, focusable = true).testTag("register-phone"), required = true,
                    )
                    // No maxLength: the field would cut a paste such as "12-345" before the model drops the dash and keeps five digits.
                    OmniTextField(
                        value = s.clientNumber, onValueChange = model::setClientNumber, label = str(K.MEMBER_ADMIN_CLIENT_NUMBER),
                        keyboard = KeyboardType.Number, ltr = true,
                        error = s.clientNumberError?.let { resolveError(it, ctx) }, modifier = Modifier.fieldTarget(clientAt, focusable = true).testTag("register-client"), required = true,
                    )
                    MutedText(str(K.MEMBER_ADMIN_CLIENT_NUMBER_HINT))
                    // Optional, so it sits under the two required fields and says so (D466).
                    Text(str(K.REGISTER_MORE_DETAILS), color = LocalOmniColors.current.text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.testTag("register-more-details"))
                    GenderBirthFields(
                        prefix = "register", gender = s.gender, birthDate = s.birthDate, birthError = s.birthError,
                        onGender = model::setGender, onBirthDate = model::setBirthDate, birthTarget = birthAt,
                    )
                    OmniTextField(
                        value = s.email, onValueChange = model::setEmail, label = str(K.DETAILS_EMAIL), keyboard = KeyboardType.Email, ltr = true,
                        error = s.emailError?.let { str(it) }, modifier = Modifier.fieldTarget(emailAt, focusable = true).testTag("register-email"),
                    )
                    if (model.mayActivate) {
                        SwitchRow(str(K.MEMBER_ADMIN_ACTIVATE_NOW), s.activateNow, "register-activate", onChange = model::setActivateNow)
                    } else {
                        MutedText(str(K.MEMBER_ADMIN_STARTS_INACTIVE), Modifier.testTag("register-starts-inactive"))
                    }
                    if (s.existing) {
                        OmniButton(
                            str(K.MEMBER_ADMIN_OPEN_EXISTING), onClick = { scope.launch { model.openExisting() } },
                            variant = ButtonVariant.Secondary, modifier = Modifier.fieldTarget(existingAt, focusable = true).testTag("register-open-existing"),
                        )
                        if (s.existingNotFound) {
                            Text(str(K.MEMBER_ADMIN_EXISTING_NOT_FOUND), color = LocalOmniColors.current.danger, modifier = Modifier.testTag("register-existing-not-found"))
                        }
                    }
                }
            }
        }
    }
}
