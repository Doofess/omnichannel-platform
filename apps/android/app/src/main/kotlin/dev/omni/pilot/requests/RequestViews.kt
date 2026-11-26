package dev.omni.pilot.requests

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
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
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniCard
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.Instant
import kotlinx.coroutines.CoroutineScope

/** The request a decision window is open for, and in which mode. */
private data class Acting(val id: String, val mode: DecideMode)

/**
 * The Requests section of Home (D327): the open requests oldest first with their age, each decided in a centred window;
 * below them the last decisions, read-only. The header counts the open rows this role may decide. [scope] is the app
 * scope, so a decision is announced even if the window has gone.
 * Tags: `requests-section`, `requests-open-count`, `requests-error`, `requests-empty`, `requests-recent`.
 */
@Composable
fun RequestsSection(model: RequestsModel, scope: CoroutineScope, modifier: Modifier = Modifier) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val s by model.state.collectAsState()
    var acting by remember { mutableStateOf<Acting?>(null) }
    val now = model.now()
    Column(modifier.fillMaxWidth().testTag("requests-section"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                str(K.REQUESTS_TITLE), color = c.text, style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.weight(1f).semantics { heading() },
            )
            if (s.decidable > 0) MutedText(str(K.REQUESTS_OPEN_COUNT, "n" to s.decidable), Modifier.testTag("requests-open-count"))
        }
        s.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("requests-error")) }
        if (s.loaded && s.error == null && s.open.isEmpty()) MutedText(str(K.REQUESTS_EMPTY), Modifier.testTag("requests-empty"))
        for (r in s.open) {
            RequestCard(r, model.role, model.powers, model.staffId, now, onAct = { mode -> acting = Acting(r.id, mode) })
        }
        if (s.recent.isNotEmpty()) {
            Text(
                str(K.REQUESTS_RECENT), color = c.text, style = MaterialTheme.typography.titleSmall,
                modifier = Modifier.testTag("requests-recent").semantics { heading() },
            )
            for (r in s.recent) RequestCard(r, model.role, model.powers, model.staffId, now, onAct = {})
        }
    }
    acting?.let { a ->
        val decide = remember(a) { model.decide(a.mode, a.id, scope) }
        DecideDialog(decide, onDone = { acting = null }, onDismiss = { acting = null })
    }
}

/**
 * One request: what, for whom, who asked and why, and the buttons the acting role's rules allow. A decided row is read-only.
 * Tags: `request-card`, `request-age`, `request-state`, `request-mine`, `request-approve`, `request-reject`, `request-withdraw`.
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
) {
    val c = LocalOmniColors.current
    val open = request.state == CreditRequestState.OPEN
    val partner = request.partner
    val kind = when {
        request.kind == CreditRequestKind.FREE_WORKOUT && partner != null -> K.REQUESTS_KIND_FREE_COUPLES
        request.kind == CreditRequestKind.FREE_WORKOUT -> K.REQUESTS_KIND_FREE
        else -> K.REQUESTS_KIND_NO_CHARGE
    }
    val stateKey = when (request.state) {
        CreditRequestState.APPROVED -> K.REQUESTS_STATE_APPROVED
        CreditRequestState.REJECTED -> K.REQUESTS_STATE_REJECTED
        CreditRequestState.WITHDRAWN -> K.REQUESTS_STATE_WITHDRAWN
        else -> null
    }
    val ageText = when (val age = requestAge(request.created_at, now)) {
        RequestAge.Today -> str(K.REQUESTS_AGE_TODAY)
        RequestAge.Yesterday -> str(K.REQUESTS_AGE_YESTERDAY)
        is RequestAge.Days -> str(K.REQUESTS_AGE_DAYS, "n" to age.n)
    }
    val decide = mayDecide(request, powers, ownStaffId)
    val withdraw = mayWithdraw(request, powers, ownStaffId, role.wire)
    val mine = open && isOwn(request, ownStaffId)
    OmniCard(onClick = null, modifier = modifier.fillMaxWidth().testTag("request-card")) {
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(str(kind), color = c.text, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                if (open) {
                    MutedText(ageText, Modifier.testTag("request-age"))
                } else if (stateKey != null) {
                    Text(str(stateKey), color = c.text, fontWeight = FontWeight.Bold, modifier = Modifier.testTag("request-state"))
                }
            }
            Text(if (partner != null) "${request.member.display_name} + ${partner.display_name}" else request.member.display_name, color = c.text)
            request.appointment?.let { a ->
                MutedText(str(K.REQUESTS_SESSION, "when" to "${dateText(JerusalemTime.localDate(a.starts_at))} ${isolate(JerusalemTime.formatTime(a.starts_at))}"))
            }
            // Typed text stays as written (S11, D519). Compose reads each line in the direction of its own text; the full
            // width lets it also start at that direction's edge, so a Hebrew note in the English app sits on the right.
            Text(request.reason, color = c.text, modifier = Modifier.fillMaxWidth().testTag("request-reason"))
            MutedText(str(K.REQUESTS_BY, "name" to request.requested_by.display_name))
            request.decided_by?.let { MutedText(str(K.REQUESTS_DECIDED_BY, "name" to it.display_name)) }
            request.decision_note?.let { Text(it, color = c.text, modifier = Modifier.fillMaxWidth().testTag("request-note")) }
            if (mine) MutedText(str(K.REQUESTS_MINE), Modifier.testTag("request-mine"))
            if (decide) {
                OmniButton(str(K.REQUESTS_APPROVE), onClick = { onAct(DecideMode.Approve) }, modifier = Modifier.testTag("request-approve"))
                OmniButton(str(K.REQUESTS_REJECT), onClick = { onAct(DecideMode.Reject) }, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("request-reject"))
            }
            if (withdraw) {
                OmniButton(str(K.REQUESTS_WITHDRAW), onClick = { onAct(DecideMode.Withdraw) }, variant = ButtonVariant.Quiet, modifier = Modifier.testTag("request-withdraw"))
            }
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
