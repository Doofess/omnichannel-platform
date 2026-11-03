package dev.omni.pilot.requests

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.Instant
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * One request opened from its notice (D327): read by id, so it shows whatever state it is in. An open row acts as in the
 * list; a decided one is read-only. A request that is not in this branch, or hidden from the acting role, is `NOT_FOUND`
 * and shows only [K.REQUESTS_GONE]. [scope] is the app scope for the decision write. [now] is the instant ages count against.
 * Tags: `request-screen`, `request-back`, `request-gone`, `request-error`, `request-retry`, and the card's and window's tags.
 */
@Composable
fun RequestScreen(
    vm: RequestDetailModel,
    scope: CoroutineScope,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    now: () -> Instant = { Instant.now() },
) {
    val state by vm.state.collectAsState()
    val ctx = LocalStrings.current
    val c = LocalOmniColors.current
    val uiScope = rememberCoroutineScope()
    var mode by remember { mutableStateOf<DecideMode?>(null) }
    LaunchedEffect(vm) { vm.load() }
    Screen(title = str(K.REQUESTS_TITLE), modifier = modifier.testTag("request-screen")) {
        OmniButton(str(K.COMMON_BACK), onClick = onBack, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("request-back"))
        when (val s = state) {
            RequestDetailState.Loading -> Unit
            RequestDetailState.Gone -> Text(str(K.REQUESTS_GONE), color = c.text, modifier = Modifier.testTag("request-gone"))
            is RequestDetailState.Failed -> {
                Banner(resolveError(s.error, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("request-error"))
                OmniButton(str(K.COMMON_RETRY), onClick = { uiScope.launch { vm.load() } }, modifier = Modifier.testTag("request-retry"))
            }
            is RequestDetailState.Loaded ->
                RequestCard(s.request, vm.role, vm.powers, vm.staffId, now(), onAct = { mode = it })
        }
    }
    mode?.let { m ->
        val decide = remember(m) { vm.decide(m, scope) }
        DecideDialog(decide, onDone = { mode = null; uiScope.launch { vm.load() } }, onDismiss = { mode = null })
    }
}
