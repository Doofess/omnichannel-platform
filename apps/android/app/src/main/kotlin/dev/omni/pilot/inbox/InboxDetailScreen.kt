package dev.omni.pilot.inbox

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import dev.omni.pilot.onboarding.resolveError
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
import kotlinx.coroutines.launch

/**
 * One notification. An appointment target shows a button that runs [onOpenAppointment] with its id (tag `inbox-open`);
 * a member's couple notice shows `inbox-open-home` ([onOpenHome]); staff get `inbox-open-member` for a member or couple
 * notice ([onOpenMember] with the member id; a failed couple read does nothing); staff get `inbox-open-request` for a
 * credit request notice ([onOpenRequest] with the request id, D327).
 */
@Composable
fun InboxDetailScreen(
    vm: InboxDetailViewModel,
    onBack: () -> Unit,
    onOpenHome: () -> Unit,
    onOpenMember: (String) -> Unit,
    modifier: Modifier = Modifier,
    onOpenAppointment: (String) -> Unit = {},
    onOpenRequest: (String) -> Unit = {},
    onOpenTour: (String) -> Unit = {},
) {
    val state by vm.state.collectAsState()
    val ctx = LocalStrings.current
    val c = LocalOmniColors.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(vm) { vm.load() }

    Screen(title = null, modifier = modifier.testTag("inbox-detail")) {
        OmniButton(str(K.COMMON_BACK), onClick = onBack, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("inbox-back"))
        when (val s = state) {
            InboxDetailState.Loading -> Unit
            InboxDetailState.Gone -> Text(str(K.INBOX_GONE), color = c.text, modifier = Modifier.testTag("inbox-gone"))
            is InboxDetailState.Failed -> {
                Banner(resolveError(s.error, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("inbox-error"))
                OmniButton(str(K.COMMON_RETRY), onClick = { scope.launch { vm.load() } }, modifier = Modifier.testTag("inbox-retry"))
            }
            is InboxDetailState.Loaded -> {
                val n = s.notification
                Text(n.title, style = MaterialTheme.typography.headlineSmall, color = c.text, modifier = Modifier.semantics { heading() })
                Text(n.body, color = c.text)
                MutedText(formatWhen(n.created_at, ctx.lang))
                if (n.target.kind == "appointment") {
                    OmniButton(str(K.APPOINTMENTS_OPEN_FROM_INBOX), onClick = { onOpenAppointment(n.target.id) }, modifier = Modifier.testTag("inbox-open"))
                }
                val kind = n.target.kind
                if (vm.isMember && kind == "couple") {
                    OmniButton(str(K.INBOX_OPEN_HOME), onClick = onOpenHome, modifier = Modifier.testTag("inbox-open-home"))
                }
                if (!vm.isMember && (kind == "member" || kind == "couple")) {
                    OmniButton(
                        str(K.INBOX_OPEN_MEMBER),
                        onClick = { scope.launch { vm.memberTarget()?.let(onOpenMember) } },
                        modifier = Modifier.testTag("inbox-open-member"),
                    )
                }
                if (!vm.isMember && kind == "tour") {
                    OmniButton(str(K.TOURS_OPEN), onClick = { onOpenTour(n.target.id) }, modifier = Modifier.testTag("inbox-open-tour"))
                }
                if (!vm.isMember && kind == "credit_request") {
                    OmniButton(str(K.REQUESTS_OPEN), onClick = { onOpenRequest(n.target.id) }, modifier = Modifier.testTag("inbox-open-request"))
                }
            }
        }
    }
}
