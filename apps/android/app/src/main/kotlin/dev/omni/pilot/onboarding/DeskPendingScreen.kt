package dev.omni.pilot.onboarding

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.model.MeDeskVerification
import dev.omni.pilot.api.model.MeDeskVerificationState
import dev.omni.pilot.api.withdrawDeskRequest
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

// Built from code points: lint reads a literal bidi control character in source as spoofing.
private val LRI = 0x2066.toChar().toString()
private val PDI = 0x2069.toChar().toString()

/** Text that keeps its left-to-right order inside a right-to-left line (references, numbers, times). */
private fun isolate(text: String): String = LRI + text + PDI

/** [error] is an [errorRef]. */
data class DeskPendingState(val busy: Boolean = false, val error: String? = null)

/** D201. The desk request screen: check again, or give up the request and use a WhatsApp code. */
class DeskPendingViewModel(
    private val api: ApiClient,
    private val calls: IdempotentCall,
    private val refreshMe: suspend () -> Unit,
) {
    private val _state = MutableStateFlow(DeskPendingState())
    val state: StateFlow<DeskPendingState> = _state.asStateFlow()
    private val inFlight = AtomicBoolean(false)

    private suspend fun single(block: suspend () -> Unit) {
        if (!inFlight.compareAndSet(false, true)) return
        _state.update { DeskPendingState(busy = true) }
        try {
            block()
        } finally {
            _state.update { it.copy(busy = false) }
            inFlight.set(false)
        }
    }

    suspend fun checkAgain() = single { refreshMe() }

    suspend fun useCode() = single {
        try {
            calls.run("desk-withdraw") { key -> api.withdrawDeskRequest(Mutation(key)) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = errorRef(e)) }
        }
        // A closed request (approved or declined meanwhile) is also settled by reading the account again.
        refreshMe()
    }
}

/**
 * The branch time of an ISO instant: "26 באוקטובר, 16:00" (Asia/Jerusalem). The time is an LTR isolate; an unreadable
 * value is shown as it came.
 */
internal fun formatWhen(iso: String, lang: Lang): String =
    try {
        val at = Instant.parse(iso).atZone(ZoneId.of("Asia/Jerusalem"))
        val day = DateTimeFormatter.ofPattern("d MMMM", if (lang == Lang.he) Locale.forLanguageTag("he-IL") else Locale.UK).format(at)
        "$day, ${isolate(DateTimeFormatter.ofPattern("HH:mm", Locale.UK).format(at))}"
    } catch (_: Exception) {
        iso
    }

@Composable
fun DeskPendingScreen(
    vm: DeskPendingViewModel,
    desk: MeDeskVerification?,
    onSignOut: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val state by vm.state.collectAsState()
    val ctx = LocalStrings.current
    val scope = rememberCoroutineScope()
    val open = desk?.takeIf { it.state == MeDeskVerificationState.OPEN }

    Screen(title = str(K.DESK_PENDING_TITLE), modifier = modifier) {
        when (desk?.state) {
            MeDeskVerificationState.DECLINED ->
                Banner(str(K.DESK_PENDING_DECLINED), tone = BannerTone.Danger, modifier = Modifier.testTag("desk-notice"))
            MeDeskVerificationState.EXPIRED ->
                Banner(str(K.DESK_PENDING_EXPIRED), tone = BannerTone.Danger, modifier = Modifier.testTag("desk-notice"))
            else -> Text(str(K.DESK_PENDING_BODY), color = LocalOmniColors.current.text)
        }
        if (open != null) {
            MutedText(str(K.DESK_PENDING_REFERENCE))
            open.reference?.let {
                Text(
                    isolate(it),
                    style = MaterialTheme.typography.headlineMedium,
                    color = LocalOmniColors.current.text,
                    modifier = Modifier.testTag("desk-reference"),
                )
            }
            open.phone_e164?.let { MutedText(isolate(it), Modifier.testTag("desk-phone")) }
            open.requested_at?.let { MutedText(formatWhen(it, ctx.lang)) }
        }
        state.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("error")) }
        if (open != null) {
            OmniButton(
                str(K.DESK_PENDING_CHECK_AGAIN),
                onClick = { scope.launch { vm.checkAgain() } },
                busy = state.busy,
                modifier = Modifier.testTag("desk-check-again"),
            )
        }
        OmniButton(
            str(K.DESK_PENDING_USE_CODE),
            onClick = { scope.launch { vm.useCode() } },
            variant = if (open != null) ButtonVariant.Secondary else ButtonVariant.Primary,
            enabled = !state.busy,
            modifier = Modifier.testTag("desk-use-code"),
        )
        OmniButton(str(K.ACCOUNT_SIGN_OUT), onClick = onSignOut, variant = ButtonVariant.Quiet, modifier = Modifier.testTag("sign-out"))
    }
}
