package dev.omni.pilot.home

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.MemberCoupleRequest
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.calendar.longDate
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
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.launch

/**
 * Every link request waiting for this member, one card each, plus the decline window (port of `CoupleRequestCards`,
 * D243). Tags: `couple-request-<id>`, `couple-request-<id>-expires`, `couple-request-<id>-error`, `couple-confirm-<id>`,
 * `couple-decline-<id>`, `couple-decline-dialog`, `couple-decline-confirm`, `couple-decline-back`.
 */
@Composable
fun CoupleRequestCards(vm: CoupleRequestsViewModel) {
    val state by vm.state.collectAsState()
    val ctx = LocalStrings.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(vm) { vm.refresh() }
    for (r in state.requests) {
        CoupleRequestCard(
            request = r,
            error = state.errors[r.id]?.let { resolveError(it, ctx) },
            busy = state.busyId != null,
            sending = state.busyId == r.id && state.declining == null,
            onConfirm = { scope.launch { vm.confirm(r.id) } },
            onDecline = { vm.askDecline(r.id) },
        )
    }
    val asked = state.requests.firstOrNull { it.id == state.declining }
    if (asked != null) {
        // The same as Expo's `showClose={false}`: the member answers with a button, never by dismissing.
        OmniDialog(
            title = str(K.COUPLE_DECLINE_TITLE), onDismiss = { vm.dismissDecline() }, showClose = false, testTag = "couple-decline-dialog",
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(str(K.COUPLE_DECLINE_BODY, "name" to asked.partner_name), color = LocalOmniColors.current.text)
                OmniButton(
                    str(K.COUPLE_DECLINE_CONFIRM), onClick = { scope.launch { vm.decline() } },
                    variant = ButtonVariant.Danger, busy = state.busyId == asked.id, modifier = Modifier.testTag("couple-decline-confirm"),
                )
                OmniButton(
                    str(K.COMMON_BACK), onClick = { vm.dismissDecline() }, variant = ButtonVariant.Secondary,
                    enabled = state.busyId == null, modifier = Modifier.testTag("couple-decline-back"),
                )
            }
        }
    }
}

@Composable
private fun CoupleRequestCard(
    request: MemberCoupleRequest,
    error: String?,
    busy: Boolean,
    sending: Boolean,
    onConfirm: () -> Unit,
    onDecline: () -> Unit,
) {
    val c = LocalOmniColors.current
    val expires = runCatching { JerusalemTime.localDate(request.expires_at) }.getOrNull()
    OmniCard(onClick = null, modifier = Modifier.fillMaxWidth().testTag("couple-request-${request.id}")) {
        Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
            Box(Modifier.width(6.dp).fillMaxHeight().background(c.accent))
            Column(Modifier.weight(1f).padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(str(K.COUPLE_CARD_TITLE), color = c.text, fontWeight = FontWeight.Bold, modifier = Modifier.semantics { heading() })
                Text(str(K.COUPLE_CARD_BODY, "name" to request.partner_name), color = c.text)
                if (expires != null) {
                    MutedText(str(K.COUPLE_CARD_EXPIRES, "date" to longDate(expires)), Modifier.testTag("couple-request-${request.id}-expires"))
                }
                if (error != null) Banner(error, tone = BannerTone.Danger, modifier = Modifier.testTag("couple-request-${request.id}-error"))
                OmniButton(
                    str(K.COUPLE_CARD_CONFIRM), onClick = onConfirm, busy = sending, enabled = !busy,
                    modifier = Modifier.testTag("couple-confirm-${request.id}"),
                )
                OmniButton(
                    str(K.COUPLE_CARD_DECLINE), onClick = onDecline, variant = ButtonVariant.Secondary, enabled = !busy,
                    modifier = Modifier.testTag("couple-decline-${request.id}"),
                )
            }
        }
    }
}
