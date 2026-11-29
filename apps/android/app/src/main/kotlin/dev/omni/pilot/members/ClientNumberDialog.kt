package dev.omni.pilot.members

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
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
import dev.omni.pilot.ui.fieldTarget
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.rememberFieldTarget

/**
 * The client-number window (plan 38, D305; port of `ClientNumberDialog.tsx`, a centred pop-up): the new number (4 or 5
 * digits, shown left to right) and a required reason. [onDone] closes it after the write; [onDismiss] closes it without.
 * Tags: `client-number-dialog`, `client-number-error`, `client-number-input`, `client-number-reason`, `client-number-confirm`.
 */
@Composable
fun ClientNumberDialog(model: ClientNumberModel, member: Member, onDone: () -> Unit, onDismiss: () -> Unit) {
    val ctx = LocalStrings.current
    val s by model.state.collectAsState()
    val done by model.done.collectAsState()
    val numberAt = rememberFieldTarget()
    val reasonAt = rememberFieldTarget()
    val bannerAt = rememberFieldTarget()
    LaunchedEffect(done) { if (done) onDone() }
    // The first field in error, in the order it shows: the number, then the reason.
    LaunchedEffect(s.focusTick) {
        if (s.focusTick > 0) {
            when {
                s.numberError != null -> numberAt.reveal(focusIt = true)
                s.reasonError -> reasonAt.reveal(focusIt = true)
            }
        }
    }
    LaunchedEffect(s.error) { if (s.error != null) bannerAt.reveal() }
    OmniDialog(
        title = str(K.MEMBER_ADMIN_FIX_CLIENT_NUMBER_TITLE, "name" to member.display_name), onDismiss = onDismiss, dismissEnabled = !s.busy,
        canDismiss = { !model.state.value.busy }, testTag = "client-number-dialog",
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            s.error?.let {
                Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.fieldTarget(bannerAt).testTag("client-number-error"))
            }
            // No maxLength: the field would cut a paste such as "54-321" before the model drops the dash and keeps five digits.
            OmniTextField(
                value = s.number, onValueChange = model::setNumber, label = str(K.MEMBER_ADMIN_NEW_CLIENT_NUMBER),
                keyboard = KeyboardType.Number, ltr = true,
                error = s.numberError?.let { resolveError(it, ctx) },
                modifier = Modifier.fieldTarget(numberAt, focusable = true).testTag("client-number-input"), required = true,
            )
            MutedText(str(K.MEMBER_ADMIN_CLIENT_NUMBER_HINT))
            OmniTextField(
                value = s.reason,
                onValueChange = model::setReason,
                label = str(K.STAFF_REASON),
                error = if (s.reasonError) str(K.COMMON_REASON_REQUIRED) else null,
                multiline = true, maxLength = 500,
                modifier = Modifier.fieldTarget(reasonAt, focusable = true).testTag("client-number-reason"), required = true,
            )
            OmniButton(str(K.STAFF_CONFIRM), onClick = model::submit, busy = s.busy, modifier = Modifier.testTag("client-number-confirm"))
        }
    }
}
