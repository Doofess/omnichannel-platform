package dev.omni.pilot.onboarding

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.model.AdmissionResultState
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** [error] is an [errorRef]. */
data class PendingState(
    val busy: Boolean = false,
    val error: String? = null,
    val stillPending: Boolean = false,
    val countdownSeconds: Int = 0,
)

/** S-03. The verified phone is not registered at the branch yet: wait, message the branch, or check again. */
class PendingViewModel(
    private val checker: AdmissionChecker,
    clock: () -> Long,
    scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(PendingState())
    val state: StateFlow<PendingState> = _state.asStateFlow()

    /** The branch's WhatsApp link exists only in an admission answer. */
    val lastAdmission = checker.last

    private val countdown = Countdown(scope, clock) { s -> _state.update { it.copy(countdownSeconds = s) } }
    private val inFlight = AtomicBoolean(false)

    suspend fun checkAgain() {
        if (countdown.running || !inFlight.compareAndSet(false, true)) return
        _state.update { it.copy(busy = true, error = null, stillPending = false) }
        try {
            checker.check()
                .onSuccess { result -> if (result.state != AdmissionResultState.ADMITTED) _state.update { it.copy(stillPending = true) } }
                .onFailure { e ->
                    if (e is ApiProblem && e.code == "RATE_LIMITED") countdown.start(retryAfter(e))
                    else _state.update { it.copy(error = errorRef(e)) }
                }
        } finally {
            _state.update { it.copy(busy = false) }
            inFlight.set(false)
        }
    }
}

@Composable
fun PendingScreen(vm: PendingViewModel, onSignOut: () -> Unit, modifier: Modifier = Modifier, onOpenBranch: () -> Unit = {}) {
    val state by vm.state.collectAsState()
    val admission by vm.lastAdmission.collectAsState()
    val ctx = LocalStrings.current
    val scope = rememberCoroutineScope()
    val uriHandler = LocalUriHandler.current
    val running = state.countdownSeconds > 0

    // Only a web link to the branch is opened: anything else (http, another scheme, nothing) is not offered.
    val whatsapp = admission?.branch_whatsapp_url?.takeIf { it.startsWith("https://") }

    Screen(title = str(K.PENDING_TITLE), modifier = modifier) {
        Text(str(K.PENDING_BODY), color = LocalOmniColors.current.text)
        if (state.stillPending) {
            Banner(str(K.PENDING_STILL_PENDING), tone = BannerTone.Info, modifier = Modifier.testTag("still-pending"))
        }
        state.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("error")) }
        if (running) MutedText(str(K.COMMON_TRY_AGAIN_IN, "seconds" to state.countdownSeconds), Modifier.testTag("countdown"))
        if (whatsapp != null) {
            OmniButton(
                str(K.PENDING_WHATSAPP),
                onClick = { uriHandler.openUri(whatsapp) },
                variant = ButtonVariant.Secondary,
                modifier = Modifier.testTag("whatsapp"),
            )
        }
        OmniButton(
            str(K.PENDING_CHECK_AGAIN),
            onClick = { scope.launch { vm.checkAgain() } },
            busy = state.busy,
            enabled = !running,
            modifier = Modifier.testTag("check-again"),
        )
        OmniButton(str(K.BRANCH_OPEN), onClick = onOpenBranch, variant = ButtonVariant.Quiet, modifier = Modifier.testTag("branch-open"))
        OmniButton(str(K.ACCOUNT_SIGN_OUT), onClick = onSignOut, variant = ButtonVariant.Quiet, modifier = Modifier.testTag("sign-out"))
    }
}
