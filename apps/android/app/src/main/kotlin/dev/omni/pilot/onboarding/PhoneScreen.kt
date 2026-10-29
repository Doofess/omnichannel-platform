package dev.omni.pilot.onboarding

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import dev.omni.pilot.api.model.MeDeskVerificationState
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.CodeField
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.Screen
import kotlinx.coroutines.launch

private const val CODE_LENGTH = 6

/**
 * S-02. Enter a phone number, receive a six-digit WhatsApp code and verify it. [deskState] is the account's last desk
 * request: a declined or expired one is explained above the number.
 */
@Composable
fun PhoneScreen(
    vm: PhoneViewModel,
    deskState: MeDeskVerificationState?,
    onSignOut: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val state by vm.state.collectAsState()
    val ctx = LocalStrings.current
    val scope = rememberCoroutineScope()
    var input by rememberSaveable { mutableStateOf("+972") }
    var code by rememberSaveable { mutableStateOf("") }
    val countdownRunning = state.countdownSeconds > 0

    Screen(title = str(K.PHONE_TITLE), modifier = modifier) {
        MutedText(str(K.PHONE_NEUTRAL))
        if (deskState == MeDeskVerificationState.DECLINED) {
            Banner(str(K.DESK_PENDING_DECLINED), tone = BannerTone.Danger, modifier = Modifier.testTag("desk-notice"))
        }
        if (deskState == MeDeskVerificationState.EXPIRED) {
            Banner(str(K.DESK_PENDING_EXPIRED), tone = BannerTone.Danger, modifier = Modifier.testTag("desk-notice"))
        }
        if (state.step == PhoneStep.Enter) {
            OmniTextField(
                value = input,
                onValueChange = { input = it },
                label = str(K.PHONE_FIELD),
                modifier = Modifier.testTag("phone-input"),
                keyboard = KeyboardType.Phone,
                ltr = true,
                error = state.phoneError?.let { resolveError(it, ctx) },
            )
        } else {
            // The number is an LTR isolate inside the sentence (the catalog marks the `phone` argument).
            MutedText(str(K.PHONE_CODE_SENT_TO, "phone" to state.phone))
            MutedText(str(K.PHONE_CODE_FIELD))
            CodeField(code, { code = it }, Modifier.testTag("code-input"), length = CODE_LENGTH)
            state.phoneError?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("phone-error")) }
        }
        state.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("error")) }
        if (countdownRunning) {
            MutedText(str(K.COMMON_TRY_AGAIN_IN, "seconds" to state.countdownSeconds), Modifier.testTag("countdown"))
        }
        if (state.step == PhoneStep.Enter) {
            OmniButton(
                text = str(K.PHONE_SEND),
                onClick = { scope.launch { vm.send(input) } },
                busy = state.busy,
                enabled = !countdownRunning,
                modifier = Modifier.testTag("send-code"),
            )
        } else {
            OmniButton(
                text = str(K.PHONE_VERIFY),
                onClick = { scope.launch { vm.verify(code) } },
                busy = state.busy,
                enabled = code.length == CODE_LENGTH,
                modifier = Modifier.testTag("verify"),
            )
            OmniButton(
                text = str(K.PHONE_RESEND),
                onClick = {
                    code = ""
                    scope.launch { vm.resend() }
                },
                variant = ButtonVariant.Secondary,
                enabled = !state.busy && !countdownRunning,
                modifier = Modifier.testTag("resend"),
            )
            OmniButton(
                text = str(K.PHONE_CHANGE_NUMBER),
                onClick = {
                    code = ""
                    vm.changeNumber()
                },
                variant = ButtonVariant.Secondary,
                modifier = Modifier.testTag("change-number"),
            )
            if (state.deskOffered) {
                OmniButton(
                    text = str(K.PHONE_DESK_INSTEAD),
                    onClick = { scope.launch { vm.deskInstead() } },
                    variant = ButtonVariant.Secondary,
                    enabled = !state.busy,
                    modifier = Modifier.testTag("desk-instead"),
                )
            }
        }
        OmniButton(str(K.ACCOUNT_SIGN_OUT), onClick = onSignOut, variant = ButtonVariant.Quiet, modifier = Modifier.testTag("sign-out"))
    }
}
