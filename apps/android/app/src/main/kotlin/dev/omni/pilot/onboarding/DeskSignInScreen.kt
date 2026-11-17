package dev.omni.pilot.onboarding

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.formatPhone
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** One status call every 5 s while the screen is shown; the server allows one per 3 s. */
const val DESK_POLL_MS = 5_000L

/**
 * D378. The desk sign-in screen: the person shows the reference at reception and the screen waits for the approval,
 * asking the server every [DESK_POLL_MS] while it is at least STARTED. An approval signs in through the model's
 * finisher, which swaps this screen out; a closed request puts the phone screen back with its notice.
 */
@Composable
fun DeskSignInScreen(model: DeskSignInModel, modifier: Modifier = Modifier) {
    val state by model.state.collectAsState()
    val ctx = LocalStrings.current
    val scope = rememberCoroutineScope()
    val lifecycleOwner = LocalLifecycleOwner.current

    LaunchedEffect(lifecycleOwner, model) {
        lifecycleOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (model.state.value.ticket != null) {
                model.poll()
                delay(DESK_POLL_MS)
            }
        }
    }

    val ticket = state.ticket
    Screen(title = str(K.DESK_PENDING_TITLE), modifier = modifier) {
        state.reason?.let {
            Banner(resolveError(it, ctx), tone = BannerTone.Info, modifier = Modifier.testTag("desk-reason"))
        }
        Text(str(K.DESK_PENDING_BODY), color = LocalOmniColors.current.text)
        if (ticket != null) {
            MutedText(str(K.DESK_PENDING_REFERENCE))
            Text(
                isolate(ticket.reference),
                style = MaterialTheme.typography.headlineMedium,
                color = LocalOmniColors.current.text,
                modifier = Modifier.testTag("desk-reference"),
            )
            MutedText(isolate(formatPhone(ticket.phone)), Modifier.testTag("desk-phone"))
        }
        state.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("error")) }
        OmniButton(
            str(K.DESK_PENDING_USE_CODE),
            onClick = { scope.launch { model.useCode() } },
            enabled = !state.busy,
            modifier = Modifier.testTag("desk-use-code"),
        )
    }
}
