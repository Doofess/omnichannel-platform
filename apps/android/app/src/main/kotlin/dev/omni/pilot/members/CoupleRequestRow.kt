package dev.omni.pilot.members

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.MemberOpenCoupleRequest
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.calendar.dateText
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.strings.formFor
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.theme.LocalOmniColors

/** One side of a link request: the member, whether they answered, and their form of address (D149, D152). */
private data class Side(val id: String, val name: String, val answered: Boolean, val form: Form, val tag: String)

/**
 * The partner area while a link request is open (port of `CoupleRequestRow.tsx`, plan 21): each side's state in that
 * side's own form of address, the last day to answer in words, a desk answer pair for every member who has not answered
 * ([MemberGates.canDesk], D201) and Withdraw ([MemberGates.canWithdraw]). A button only asks [onAsk]; the question and
 * the write are the window the page opens (D278).
 * Tags: `partner-request`, `partner-request-this`, `partner-request-other`, `partner-request-expires`,
 * `desk-confirm-<id>`, `desk-decline-<id>`, `request-withdraw`.
 */
@Composable
fun CoupleRequestRow(member: Member, request: MemberOpenCoupleRequest, gates: MemberGates, onAsk: (RequestAction) -> Unit) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val sides = listOf(
        Side(member.id, member.display_name, request.this_answer != null, formFor(member.form_of_address), "this"),
        Side(request.other_member_id, request.other_display_name, request.other_answer != null, formFor(request.other_form_of_address), "other"),
    )
    Column(Modifier.fillMaxWidth().testTag("partner-request"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            str(K.PARTNER_PENDING), color = c.text, style = MaterialTheme.typography.titleSmall,
            modifier = Modifier.semantics { heading() },
        )
        for (s in sides) {
            val state = Strings.tAbout(s.form, if (s.answered) K.PARTNER_ANSWERED else K.PARTNER_WAITING, ctx)
            Text(str(K.PARTNER_SIDE_STATE, "name" to s.name, "state" to state), color = c.text, modifier = Modifier.testTag("partner-request-${s.tag}"))
        }
        val expires = runCatching { JerusalemTime.localDate(request.expires_at) }.getOrNull()
        if (expires != null) MutedText(str(K.PARTNER_EXPIRES_ON, "date" to dateText(expires)), Modifier.testTag("partner-request-expires"))
        if (gates.canDesk) {
            for (s in sides.filter { !it.answered }) {
                OmniButton(
                    str(K.PARTNER_DESK_CONFIRM, "name" to s.name),
                    onClick = { onAsk(RequestAction.Desk(s.id, s.name, "confirm")) },
                    variant = ButtonVariant.Secondary, modifier = Modifier.testTag("desk-confirm-${s.id}"),
                )
                OmniButton(
                    str(K.PARTNER_DESK_DECLINE, "name" to s.name),
                    onClick = { onAsk(RequestAction.Desk(s.id, s.name, "decline")) },
                    variant = ButtonVariant.Secondary, modifier = Modifier.testTag("desk-decline-${s.id}"),
                )
            }
        }
        if (gates.canWithdraw) {
            OmniButton(str(K.PARTNER_WITHDRAW), onClick = { onAsk(RequestAction.Withdraw) }, variant = ButtonVariant.Danger, modifier = Modifier.testTag("request-withdraw"))
        }
    }
}
