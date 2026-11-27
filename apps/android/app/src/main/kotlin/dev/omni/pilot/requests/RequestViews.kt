package dev.omni.pilot.requests

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.CreditRequest
import dev.omni.pilot.api.model.CreditRequestKind
import dev.omni.pilot.api.model.CreditRequestState
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.calendar.dateText
import dev.omni.pilot.members.ExpiryField
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniCard
import dev.omni.pilot.ui.OmniIconButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.drawsIcon
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.Instant

/**
 * One request: what, for whom, who asked and why, and what the acting role's rules allow: round ✓ and ✗ on the name's row
 * (they open the decision window) and Withdraw. A decided request is read-only. When [onOpen] is given, a tap on the card
 * runs it (the buttons keep their own taps); the card is not one merged clickable, so its buttons stay separate nodes.
 * Tags: `request-card`, `request-age`, `request-age-icon`, `request-name`, `request-meta`, `request-state`, `request-mine`,
 * `request-approve`, `request-reject`, `request-withdraw`, and the typed `request-reason`, `request-note`.
 */
@Composable
fun RequestCard(
    request: CreditRequest,
    role: ActingRole,
    powers: RequestPowers,
    ownStaffId: String?,
    now: Instant,
    onAct: (DecideMode) -> Unit,
    modifier: Modifier = Modifier,
    onOpen: (() -> Unit)? = null,
) {
    val c = LocalOmniColors.current
    val open = request.state == CreditRequestState.OPEN
    val kind = requestKindKey(request)
    val stateKey = requestStateKey(request)
    val (ageShort, ageLong) = when (val age = requestAge(request.created_at, now)) {
        RequestAge.Today -> str(K.REQUESTS_AGE_TODAY_SHORT) to str(K.REQUESTS_AGE_TODAY)
        RequestAge.Yesterday -> str(K.REQUESTS_AGE_YESTERDAY_SHORT) to str(K.REQUESTS_AGE_YESTERDAY)
        is RequestAge.Days -> str(K.REQUESTS_AGE_DAYS_SHORT, "n" to age.n) to str(K.REQUESTS_AGE_DAYS, "n" to age.n)
    }
    val decide = mayDecide(request, powers, ownStaffId)
    val withdraw = mayWithdraw(request, powers, ownStaffId, role.wire)
    val mine = open && isOwn(request, ownStaffId)
    val who = requestWho(request)
    val by = str(K.REQUESTS_BY, "name" to request.requested_by.display_name)
    // One muted line: who asked, and for a session credit return the cancelled session's time (S14).
    val meta = request.appointment?.let { a ->
        by + " · " + str(K.REQUESTS_SESSION, "when" to "${dateText(JerusalemTime.localDate(a.starts_at))} ${isolate(JerusalemTime.formatTime(a.starts_at))}")
    } ?: by
    val tap = if (onOpen == null) {
        Modifier
    } else {
        Modifier.pointerInput(onOpen) { detectTapGestures { onOpen() } }.semantics { onClick { onOpen(); true } }
    }
    OmniCard(onClick = null, modifier = modifier.fillMaxWidth().testTag("request-card").then(tap)) {
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(str(kind), color = c.text, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                if (open) {
                    // The hourglass and a short word; a screen reader hears the long phrase ("Open 5 days").
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(AppIcons.HourglassMedium, contentDescription = null, tint = c.muted, modifier = Modifier.size(16.dp).drawsIcon("request-age-icon", AppIcons.HourglassMedium))
                        MutedText(ageShort, Modifier.testTag("request-age").semantics { contentDescription = ageLong })
                    }
                } else if (stateKey != null) {
                    Text(str(stateKey), color = c.text, fontWeight = FontWeight.Bold, modifier = Modifier.testTag("request-state"))
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(who, color = c.text, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f).testTag("request-name"))
                if (decide) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OmniIconButton(
                            AppIcons.Check, str(K.REQUESTS_APPROVE_FOR, "name" to who), onClick = { onAct(DecideMode.Approve) },
                            modifier = Modifier.testTag("request-approve"), variant = ButtonVariant.Primary,
                        )
                        OmniIconButton(
                            AppIcons.outline(AppIcons.X), str(K.REQUESTS_REJECT_FOR, "name" to who), onClick = { onAct(DecideMode.Reject) },
                            modifier = Modifier.testTag("request-reject"), variant = ButtonVariant.Secondary,
                        )
                    }
                }
            }
            // Typed text stays as written (S11, D519). Compose reads each line in the direction of its own text; the full
            // width lets it also start at that direction's edge, so a Hebrew note in the English app sits on the right.
            Text(request.reason, color = c.text, modifier = Modifier.fillMaxWidth().testTag("request-reason"))
            MutedText(meta, Modifier.testTag("request-meta"))
            request.decided_by?.let { MutedText(str(K.REQUESTS_DECIDED_BY, "name" to it.display_name)) }
            request.decision_note?.let { Text(it, color = c.text, modifier = Modifier.fillMaxWidth().testTag("request-note")) }
            if (mine) MutedText(str(K.REQUESTS_MINE), Modifier.testTag("request-mine"))
            if (withdraw) {
                OmniButton(str(K.REQUESTS_WITHDRAW), onClick = { onAct(DecideMode.Withdraw) }, variant = ButtonVariant.Quiet, modifier = Modifier.testTag("request-withdraw"))
            }
        }
    }
}

private fun requestKindKey(request: CreditRequest): String = when {
    request.kind == CreditRequestKind.FREE_WORKOUT && request.partner != null -> K.REQUESTS_KIND_FREE_COUPLES
    request.kind == CreditRequestKind.FREE_WORKOUT -> K.REQUESTS_KIND_FREE
    else -> K.REQUESTS_KIND_NO_CHARGE
}

private fun requestStateKey(request: CreditRequest): String? = when (request.state) {
    CreditRequestState.APPROVED -> K.REQUESTS_STATE_APPROVED
    CreditRequestState.REJECTED -> K.REQUESTS_STATE_REJECTED
    CreditRequestState.WITHDRAWN -> K.REQUESTS_STATE_WITHDRAWN
    else -> null
}

/** The member's name, or both partners joined as `A + B`. */
private fun requestWho(request: CreditRequest): String =
    request.partner?.let { "${request.member.display_name} + ${it.display_name}" } ?: request.member.display_name

/**
 * A decided request as one tight row (S14): `<kind> · <name>` on one line, cut with an ellipsis,
 * and the state word at the end, never cut. The whole row opens the request through [onOpen].
 * Tags: `request-row`, `request-state`.
 */
@Composable
fun RequestRow(request: CreditRequest, onOpen: () -> Unit, modifier: Modifier = Modifier) {
    val c = LocalOmniColors.current
    val stateKey = requestStateKey(request)
    OmniCard(onClick = onOpen, modifier = modifier.fillMaxWidth().testTag("request-row")) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                str(requestKindKey(request)) + " · " + requestWho(request), color = c.text,
                maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
            )
            if (stateKey != null) Text(str(stateKey), color = c.text, fontWeight = FontWeight.Bold, modifier = Modifier.testTag("request-state"))
        }
    }
}

/**
 * The centred window that approves, rejects or withdraws a request (D278, D327). Approve and reject take an optional note;
 * approving a free workout also takes an optional expiry ("no expiry" by default, never in the past). A closed request shows
 * its error and Confirm stays off. [onDone] and [onDismiss] close it.
 * Tags: `decide-dialog`, `decide-error`, `decide-note`, `decide-expiry-*` (the expiry field), `decide-expiry-error`, `decide-confirm`.
 */
@Composable
fun DecideDialog(model: DecideModel, onDone: () -> Unit, onDismiss: () -> Unit) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val s by model.state.collectAsState()
    val done by model.done.collectAsState()
    LaunchedEffect(done) { if (done) onDone() }
    val row = model.row()
    val free = row?.kind == CreditRequestKind.FREE_WORKOUT
    val partner = row?.partner
    val a = row?.member?.display_name.orEmpty()
    val b = partner?.display_name.orEmpty()
    val body = when {
        model.mode == DecideMode.Reject -> str(K.REQUESTS_REJECT_BODY)
        model.mode == DecideMode.Withdraw -> str(K.REQUESTS_WITHDRAW_BODY)
        free && partner != null -> str(K.REQUESTS_APPROVE_FREE_COUPLES, "a" to a, "b" to b)
        free -> str(K.REQUESTS_APPROVE_FREE, "name" to a)
        partner != null -> str(K.REQUESTS_APPROVE_NO_CHARGE_COUPLES, "a" to a, "b" to b)
        else -> str(K.REQUESTS_APPROVE_NO_CHARGE, "name" to a)
    }
    val (title, label) = when (model.mode) {
        DecideMode.Approve -> K.REQUESTS_APPROVE_TITLE to K.REQUESTS_APPROVE
        DecideMode.Reject -> K.REQUESTS_REJECT_TITLE to K.REQUESTS_REJECT
        DecideMode.Withdraw -> K.REQUESTS_WITHDRAW_TITLE to K.REQUESTS_WITHDRAW
    }
    OmniDialog(title = str(title), onDismiss = onDismiss, dismissEnabled = !s.busy, canDismiss = { !model.state.value.busy }, testTag = "decide-dialog") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            s.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("decide-error")) }
            if (!s.closed) {
                Text(body, color = c.text)
                if (model.mode != DecideMode.Withdraw) {
                    OmniTextField(
                        value = s.note, onValueChange = model::setNote, label = str(K.REQUESTS_NOTE),
                        multiline = true, maxLength = 500, modifier = Modifier.testTag("decide-note"),
                    )
                }
                if (model.mode == DecideMode.Approve && free) {
                    ExpiryField(
                        value = s.expiresOn ?: model.today, none = s.noExpiry,
                        onStep = model::stepExpiry, onNone = { model.setExpiry(it) }, prefix = "decide-expiry",
                    )
                    if (s.expiryError) Text(str(K.PACKAGES_EXPIRY_PAST), color = c.danger, modifier = Modifier.testTag("decide-expiry-error"))
                }
            }
            OmniButton(
                str(label), onClick = model::submit,
                variant = if (model.mode == DecideMode.Reject) ButtonVariant.Danger else ButtonVariant.Primary,
                busy = s.busy, enabled = !s.closed, modifier = Modifier.testTag("decide-confirm"),
            )
        }
    }
}
