package dev.omni.pilot.onboarding

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.omni.pilot.R
import dev.omni.pilot.api.model.Locale
import dev.omni.pilot.auth.RememberedAccount
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.CodeField
import dev.omni.pilot.ui.LegalLine
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.Wordmark
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.formatPhone
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.launch

private const val CODE_LENGTH = 6

/**
 * S-02, the signed-out screen. Enter a phone number, receive a six-digit WhatsApp code and verify it. [sessionEnded]
 * shows the "you were signed out" notice (the access-off one when [accessOff], D499; the now-staff one when [nowStaff], D500) until a code is sent ([onNoticeSeen]); [branchSignedOut] shows the `BRANCH_SIGNED_OUT` text instead (S03). The line under the field points to
 * reception and the screen has no branch links (D456). With a [remembered] account the number step shows its card
 * instead of the field until the person picks the field (D455); the card's tap
 * sends the code like "Send code", and its x asks to forget the entry ([onForgetRemembered]). On the code step
 * Android's back returns to the number step (waiting while the code is checked); the number step leaves back to the system.
 */
@Composable
fun PhoneScreen(
    vm: PhoneViewModel,
    sessionEnded: Boolean,
    onNoticeSeen: () -> Unit,
    modifier: Modifier = Modifier,
    accessOff: Boolean = false,
    nowStaff: Boolean = false,
    branchSignedOut: Boolean = false,
    remembered: RememberedAccount? = null,
    onForgetRemembered: suspend () -> Unit = {},
) {
    val state by vm.state.collectAsState()
    val ctx = LocalStrings.current
    val locale = if (ctx.lang == Lang.he) Locale.he else Locale.en
    val scope = rememberCoroutineScope()
    val desk by vm.desk.state.collectAsState()
    // The number of the last desk request comes back when that request closed, so the person need not type it again.
    var input by rememberSaveable { mutableStateOf(desk.lastPhone ?: "+972") }
    var code by rememberSaveable { mutableStateOf("") }
    val countdownRunning = state.countdownSeconds > 0
    // The person chose the number field over the remembered card. It starts true when a closed reception request was for
    // another number than the remembered one, so that number (pre-filled) is what the person sees.
    // The pick is kept in the view model; until then the default applies.
    val picked by vm.numberChosen.collectAsState()
    val numberChosen = picked ?: (desk.lastPhone != null && desk.lastPhone != remembered?.phoneE164)
    // Review C: the "already sent" wait belongs to one number; it shows and blocks only while that number is the one to send to.
    val typedPhone = if (state.step == PhoneStep.Enter && remembered != null && !numberChosen) remembered.phoneE164 else normalizePhone(input)
    val forRefused = typedPhone != null && typedPhone == state.phone
    val sendBlocked = countdownRunning && !(state.alreadySent && !forRefused)
    // Keyed by the account, so the confirmation never carries over to another account or a forgotten one.
    var forgetAsked by rememberSaveable(remembered?.accountId) { mutableStateOf(false) }
    val showCard = state.step == PhoneStep.Enter && remembered != null && !numberChosen
    // On the code step Android's back returns to the number step, as the change-number button does (D494); it waits while the code is checked.
    // The view that shows then is the one the person came from. On the number view with a remembered account back returns to
    // the card; with none nothing is intercepted, so back leaves the app.
    val toNumberStep = {
        code = ""
        vm.changeNumber()
    }
    BackHandler(enabled = state.step != PhoneStep.Enter) {
        if (!state.busy) toNumberStep()
    }
    BackHandler(enabled = state.step == PhoneStep.Enter && remembered != null && numberChosen) { vm.chooseNumber(false) }

    Screen(
        title = null,
        modifier = modifier,
        bottom = {
            MutedText(str(K.PHONE_NEUTRAL))
        },
    ) {
        // Air above the logo: it is the one heavy element and should not sit against the status bar.
        Wordmark(Modifier.padding(top = 40.dp))
        if (state.step == PhoneStep.Enter) {
            Text(
                str(if (showCard) K.AUTH_REMEMBERED_HEADING else K.SIGN_IN_PHONE_INSTEAD),
                modifier = Modifier.fillMaxWidth().semantics { heading() },
                color = LocalOmniColors.current.text,
                textAlign = TextAlign.Center,
                style = MaterialTheme.typography.titleMedium,
            )
        }
        if (branchSignedOut) {
            // The person's own sign-out (S03): the error text of BRANCH_SIGNED_OUT, shown where the other end notices show.
            Banner(resolveError("BRANCH_SIGNED_OUT", ctx), tone = BannerTone.Info, modifier = Modifier.testTag("session-ended"))
        } else if (sessionEnded) {
            Banner(str(if (nowStaff) K.AUTH_SESSION_ENDED_NOW_STAFF else if (accessOff) K.AUTH_SESSION_ENDED_ACCESS_OFF else K.AUTH_SESSION_ENDED_REVOKED), tone = BannerTone.Info, modifier = Modifier.testTag("session-ended"))
        }
        desk.notice?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("desk-notice")) }
        if (showCard && remembered != null) {
            RememberedCard(
                account = remembered,
                enabled = !state.busy && !sendBlocked,
                forgetEnabled = !state.busy,
                // Exactly what "Send code" does, with the remembered number.
                onPick = {
                    onNoticeSeen()
                    vm.desk.consumeNotice()
                    scope.launch { vm.send(remembered.phoneE164, locale) }
                },
                onForget = { forgetAsked = true },
            )
            state.phoneError?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("phone-error")) }
        } else if (state.step == PhoneStep.Enter) {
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
            // This step's heading for a screen reader: the screen has no title bar, and the number step's heading is gone here.
            MutedText(
                str(K.PHONE_CODE_SENT_TO, "phone" to formatPhone(state.phone)),
                Modifier.testTag("code-sent-to").semantics { heading() },
            )
            MutedText(str(K.PHONE_CODE_FIELD))
            CodeField(code, { code = it }, Modifier.testTag("code-input"), length = CODE_LENGTH)
            state.phoneError?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("phone-error")) }
        }
        // A reception sign-in whose finish failed closes its ticket and leaves its error on the desk model.
        (state.error ?: desk.error)?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("error")) }
        if (state.alreadySent && countdownRunning) {
            if (forRefused) MutedText(str(K.PHONE_ALREADY_SENT, "seconds" to state.countdownSeconds), Modifier.testTag("already-sent"))
        } else if (countdownRunning && state.step == PhoneStep.Enter) {
            // A refused send on the number step (the card's too): the wait in minutes, as on Windows.
            MutedText(
                str(K.AUTH_CODE_RATE_LIMITED, "count" to maxOf(1, (state.countdownSeconds + 59) / 60)),
                Modifier.testTag("rate-limited"),
            )
        } else if (countdownRunning) {
            MutedText(str(K.COMMON_TRY_AGAIN_IN, "seconds" to state.countdownSeconds), Modifier.testTag("countdown"))
        }
        // D498: back to the code that was already sent, while it is valid; the same button on the card view.
        val gotCode: @Composable () -> Unit = {
            if (state.gotCodeOffered && state.step == PhoneStep.Enter && forRefused) {
                OmniButton(
                    text = str(K.PHONE_GOT_CODE),
                    onClick = {
                        code = ""
                        vm.resumeEarlierCode()
                    },
                    variant = ButtonVariant.Secondary,
                    enabled = !state.busy,
                    modifier = Modifier.testTag("got-code"),
                )
            }
        }
        if (showCard) {
            gotCode()
            OmniButton(
                text = str(K.SIGN_IN_PHONE_INSTEAD),
                onClick = { vm.chooseNumber(true) },
                variant = ButtonVariant.Quiet,
                modifier = Modifier.testTag("use-number"),
            )
            LegalLine()
        } else if (state.step == PhoneStep.Enter) {
            OmniButton(
                text = str(K.PHONE_SEND),
                onClick = {
                    onNoticeSeen()
                    vm.desk.consumeNotice()
                    scope.launch { vm.send(input, locale) }
                },
                busy = state.busy,
                enabled = !sendBlocked,
                mark = painterResource(R.drawable.brand_whatsapp),
                modifier = Modifier.testTag("send-code"),
            )
            gotCode()
            LegalLine()
        } else {
            OmniButton(
                text = str(K.PHONE_VERIFY),
                onClick = { scope.launch { vm.verify(code) } },
                busy = state.busy,
                enabled = code.length == CODE_LENGTH,
                modifier = Modifier.testTag("verify"),
            )
            if (state.resendOffered) {
                OmniButton(
                    text = str(K.PHONE_RESEND),
                    onClick = {
                        code = ""
                        onNoticeSeen()
                        vm.desk.consumeNotice()
                        scope.launch { vm.resend(locale) }
                    },
                    variant = ButtonVariant.Secondary,
                    enabled = !state.busy && !countdownRunning,
                    mark = painterResource(R.drawable.brand_whatsapp),
                    modifier = Modifier.testTag("resend"),
                )
            }
            if (state.deskOffered) {
                OmniButton(
                    text = str(K.PHONE_DESK_INSTEAD),
                    onClick = { scope.launch { vm.deskInstead() } },
                    variant = ButtonVariant.Secondary,
                    enabled = !state.busy,
                    modifier = Modifier.testTag("desk-instead"),
                )
            }
            // Beside Android's back, as on Windows (D494, revising D412 for this screen).
            OmniButton(
                text = str(K.PHONE_CHANGE_NUMBER),
                onClick = toNumberStep,
                variant = ButtonVariant.Secondary,
                enabled = !state.busy,
                modifier = Modifier.testTag("change-number"),
            )
        }
    }
    if (forgetAsked && remembered != null) {
        OmniDialog(
            title = str(K.AUTH_REMEMBERED_FORGET_PHONE_TITLE, "name" to remembered.shownName()),
            onDismiss = { forgetAsked = false },
            testTag = "forget-dialog",
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(str(K.AUTH_REMEMBERED_FORGET_PHONE_BODY), color = LocalOmniColors.current.text)
                OmniButton(
                    str(K.AUTH_REMEMBERED_FORGET_CONFIRM),
                    onClick = {
                        forgetAsked = false
                        scope.launch { onForgetRemembered() }
                    },
                    variant = ButtonVariant.Danger,
                    modifier = Modifier.testTag("forget-confirm"),
                )
                OmniButton(
                    str(K.COMMON_CANCEL),
                    onClick = { forgetAsked = false },
                    variant = ButtonVariant.Secondary,
                    modifier = Modifier.testTag("forget-cancel"),
                )
            }
        }
    }
}
