package dev.omni.pilot.members

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.strings.formFor
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.launch

/**
 * The unlink window (port of `UnlinkSheet.tsx`, a centred pop-up, ruling 5): the partner, a required reason, and a danger
 * confirm that stays disabled until the couple's version is read. [onDone] closes it after the write; [onDismiss] closes
 * it without. Tags: `unlink-dialog`, `unlink-error`, `unlink-load-error`, `unlink-reason`, `unlink-confirm`.
 */
@Composable
fun UnlinkDialog(model: UnlinkModel, member: Member, onDone: () -> Unit, onDismiss: () -> Unit) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val s by model.state.collectAsState()
    val scope = rememberCoroutineScope()
    val reasonFocus = remember { FocusRequester() }
    LaunchedEffect(model) { model.load() }
    LaunchedEffect(s.focusTick) {
        if (s.focusTick > 0 && s.reasonError) runCatching { reasonFocus.requestFocus() }
    }
    OmniDialog(title = str(K.UNLINK_ACTION), onDismiss = onDismiss, testTag = "unlink-dialog") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            s.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("unlink-error")) }
            s.loadError?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("unlink-load-error")) }
            member.partner?.let {
                Text(
                    Strings.tAbout(formFor(member.form_of_address), K.MEMBER_PARTNER, ctx, mapOf("name" to it.display_name)),
                    color = c.text,
                )
            }
            OmniTextField(
                value = s.reason,
                onValueChange = model::setReason,
                label = str(K.APPOINTMENTS_REASON),
                error = if (s.reasonError) str(K.COMMON_REASON_REQUIRED) else null,
                modifier = Modifier.focusRequester(reasonFocus).testTag("unlink-reason"),
            )
            OmniButton(
                str(K.UNLINK_CONFIRM),
                onClick = { scope.launch { if (model.confirm()) onDone() } },
                variant = ButtonVariant.Danger, enabled = s.version != null,
                busy = s.busy, modifier = Modifier.testTag("unlink-confirm"),
            )
        }
    }
}
