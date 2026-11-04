package dev.omni.pilot.onboarding

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import dev.omni.pilot.BuildInfo
import dev.omni.pilot.auth.GoogleIdResult
import dev.omni.pilot.auth.GoogleSignIn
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
import kotlinx.coroutines.launch

/** S-01. Stateless over [SignInViewModel]; the typed email and password live here so a rotation keeps them. */
@Composable
fun SignInScreen(vm: SignInViewModel, modifier: Modifier = Modifier, onOpenBranch: () -> Unit = {}) {
    val state by vm.state.collectAsState()
    val confirmed by vm.justConfirmed.collectAsState()
    val ctx = LocalStrings.current
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var email by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    val signUp = state.mode == SignInMode.SignUp

    // The confirmed banner is shown once: leaving the screen consumes it.
    if (confirmed) DisposableEffect(Unit) { onDispose { vm.consumeConfirmed() } }

    Screen(title = str(if (signUp) K.SIGN_IN_SIGN_UP else K.SIGN_IN_TITLE), modifier = modifier) {
        if (confirmed) Banner(str(K.SIGN_IN_CONFIRMED), tone = BannerTone.Success, modifier = Modifier.testTag("confirmed"))
        if (state.googleOffered) {
            OmniButton(
                text = str(K.SIGN_IN_GOOGLE),
                onClick = {
                    scope.launch {
                        vm.signInWithGoogle {
                            val activity = context.findActivity() ?: return@signInWithGoogle GoogleIdResult.Cancelled
                            GoogleSignIn(activity, BuildInfo.googleWebClientId).idToken()
                        }
                    }
                },
                variant = ButtonVariant.Secondary,
                enabled = !state.busy,
                modifier = Modifier.testTag("google"),
            )
        }
        if (!signUp) MutedText(str(K.SIGN_IN_EMAIL_PASSWORD))
        OmniTextField(email, { email = it }, str(K.SIGN_IN_EMAIL), Modifier.testTag("email"), keyboard = KeyboardType.Email, ltr = true)
        OmniTextField(password, { password = it }, str(K.SIGN_IN_PASSWORD), Modifier.testTag("password"), secure = true, ltr = true)
        state.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("error")) }
        when (val notice = state.notice) {
            SignInNotice.ResetSent -> Banner(str(K.SIGN_IN_RESET_SENT), modifier = Modifier.testTag("notice"))
            is SignInNotice.CheckEmail -> Banner(str(K.SIGN_IN_CHECK_EMAIL, "email" to notice.email), modifier = Modifier.testTag("notice"))
            null -> Unit
        }
        OmniButton(
            text = str(if (signUp) K.SIGN_IN_SIGN_UP else K.SIGN_IN_SUBMIT),
            onClick = { scope.launch { vm.submit(email, password) } },
            busy = state.busy,
            modifier = Modifier.testTag("submit"),
        )
        if (!signUp) {
            OmniButton(
                text = str(K.SIGN_IN_FORGOT_PASSWORD),
                onClick = { scope.launch { vm.forgotPassword(email) } },
                variant = ButtonVariant.Secondary,
                enabled = !state.busy,
                modifier = Modifier.testTag("forgot"),
            )
        }
        OmniButton(
            text = str(if (signUp) K.SIGN_IN_TITLE else K.SIGN_IN_SIGN_UP),
            onClick = vm::toggleMode,
            variant = ButtonVariant.Quiet,
            enabled = !state.busy,
            modifier = Modifier.testTag("toggle-mode"),
        )
        OmniButton(str(K.BRANCH_OPEN), onClick = onOpenBranch, variant = ButtonVariant.Quiet, modifier = Modifier.testTag("branch-open"))
    }
}

internal tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}
