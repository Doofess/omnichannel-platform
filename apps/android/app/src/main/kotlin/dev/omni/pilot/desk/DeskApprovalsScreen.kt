package dev.omni.pilot.desk

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import dev.omni.pilot.api.model.DeskRequestItem
import dev.omni.pilot.api.model.DeskRequestItemClient
import dev.omni.pilot.api.model.DeskRequestItemKind
import dev.omni.pilot.onboarding.formatWhen
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniCard
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** The request a decision window is open for, and how. */
private data class Picked(val item: DeskRequestItem, val choice: DeskChoice)

/**
 * The people waiting for a desk approval (D201, D378), opened from the Home card. The list is read again each time the screen
 * resumes and after every decision. A sign-in request's row hides its reference: the approver types it from the person's screen
 * in the window; an attach request keeps its reference on the row. [onBack] is the Back button.
 * Tags: `desk`, `desk-back`, `desk-error`, `desk-empty`, and per request `desk-row-ID`, `desk-reference-ID`, `desk-client-ID`,
 * `desk-staff-badge-ID`, `desk-approve-ID`, `desk-decline-ID`.
 */
@Composable
fun DeskApprovalsScreen(
    model: DeskApprovalsModel, onBack: () -> Unit, modifier: Modifier = Modifier, allowed: Boolean = true, onLost: () -> Unit = {},
) {
    LaunchedEffect(allowed) { if (!allowed) onLost() }
    if (!allowed) return
    val ctx = LocalStrings.current
    val s by model.state.collectAsState()
    val scope = rememberCoroutineScope()
    var picked by remember { mutableStateOf<Picked?>(null) }
    LifecycleResumeEffect(model) {
        val read = scope.launch { model.reload() }
        onPauseOrDispose { read.cancel() }
    }
    Screen(title = str(K.DESK_TITLE), modifier = modifier.testTag("desk")) {
        OmniButton(str(K.COMMON_BACK), onClick = onBack, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("desk-back"))
        s.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("desk-error")) }
        if (s.loaded && s.error == null && s.items.isEmpty()) MutedText(str(K.DESK_EMPTY), Modifier.testTag("desk-empty"))
        for (item in s.items) DeskRow(item, onPick = { choice -> picked = Picked(item, choice) })
    }
    picked?.let { p ->
        val decide = remember(p) { model.decide(p.item, p.choice) }
        DeskDecisionDialog(decide, p, work = scope, onDone = { picked = null }, onDismiss = { picked = null })
    }
}

/** One request: who, the phone, when, the staff badge and (for a sign-in request) the client, then Approve and Decline. */
@Composable
private fun DeskRow(item: DeskRequestItem, onPick: (DeskChoice) -> Unit) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val signIn = item.kind == DeskRequestItemKind.SIGN_IN
    OmniCard(onClick = null, modifier = Modifier.fillMaxWidth().testTag("desk-row-${item.id}")) {
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(deskName(item, ctx), color = c.text, fontWeight = FontWeight.Bold)
            MutedText(isolate(item.phone_e164))
            MutedText(formatWhen(item.requested_at, ctx.lang))
            if (item.staff != null) {
                Text(str(K.DESK_STAFF_BADGE), color = c.text, fontWeight = FontWeight.Bold, modifier = Modifier.testTag("desk-staff-badge-${item.id}"))
            }
            if (signIn) {
                val client = when (item.client) {
                    DeskRequestItemClient.ANDROID -> K.DESK_CLIENT_ANDROID
                    DeskRequestItemClient.WINDOWS -> K.DESK_CLIENT_WINDOWS
                    else -> null
                }
                if (client != null) MutedText(str(client), Modifier.testTag("desk-client-${item.id}"))
            } else {
                MutedText(isolate(item.reference), Modifier.testTag("desk-reference-${item.id}"))
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                OmniButton(
                    str(K.DESK_APPROVE), onClick = { onPick(DeskChoice.Approve) },
                    enabled = item.member != null || item.staff != null,
                    modifier = Modifier.weight(1f).testTag("desk-approve-${item.id}"),
                )
                OmniButton(
                    str(K.DESK_DECLINE), onClick = { onPick(DeskChoice.Decline) }, variant = ButtonVariant.Secondary,
                    modifier = Modifier.weight(1f).testTag("desk-decline-${item.id}"),
                )
            }
        }
    }
}

/**
 * The window that approves or declines one request. Approving a sign-in request asks the approver to type the reference the
 * person's screen shows (a left-to-right field); Continue stays off until all six characters are typed, and after a stale
 * answer. A wrong reference shows its message and the window stays open. [onDone] and [onDismiss] close it.
 * The decision runs in [work], the list screen's scope: closing the window on `done` must not cancel the list read that
 * follows the decision (live check 2026-11-08).
 * Tags: `desk-dialog`, `desk-dialog-error`, `desk-reference-input`, `desk-confirm`.
 */
@Composable
private fun DeskDecisionDialog(model: DeskDecisionModel, picked: Picked, work: CoroutineScope, onDone: () -> Unit, onDismiss: () -> Unit) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val s by model.state.collectAsState()
    LaunchedEffect(s.done) { if (s.done) onDone() }
    val item = picked.item
    val name = deskName(item, ctx)
    val body = when {
        picked.choice == DeskChoice.Decline -> str(K.DESK_CONFIRM_DECLINE)
        model.needsReference -> str(K.DESK_CONFIRM_SIGN_IN, "name" to name)
        else -> str(K.DESK_CONFIRM_APPROVE, "name" to name, "reference" to isolate(item.reference))
    }
    val title = if (picked.choice == DeskChoice.Approve) K.DESK_APPROVE else K.DESK_DECLINE
    OmniDialog(title = str(title), onDismiss = onDismiss, dismissEnabled = !s.busy, canDismiss = { !model.state.value.busy }, testTag = "desk-dialog") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            s.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("desk-dialog-error")) }
            Text(body, color = c.text)
            if (model.needsReference) {
                OmniTextField(
                    value = s.reference, onValueChange = model::setReference, label = str(K.DESK_REFERENCE_FIELD),
                    ltr = true, maxLength = 6, enabled = !s.stale && !s.busy,
                    modifier = Modifier.testTag("desk-reference-input"),
                )
            }
            OmniButton(
                str(K.COMMON_CONTINUE), onClick = { work.launch { model.confirm() } },
                variant = if (picked.choice == DeskChoice.Decline) ButtonVariant.Danger else ButtonVariant.Primary,
                enabled = model.canConfirm, busy = s.busy, modifier = Modifier.testTag("desk-confirm"),
            )
        }
    }
}
