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
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * The membership section of a member's page, under the state section (plan 38, D098, D213, D305). Every staff role sees the
 * client number line when the read carries one; a role holding the permission also gets the buttons: activate or deactivate
 * (by the member's `active` now), the membership expiry, and the client-number correction. The section is left out when it
 * would be empty. The state section keeps its inactive and expiry lines.
 * Tags: `section-membership`, `member-client-number`, `membership-activate`, `membership-deactivate`, `membership-expiry`,
 * `membership-client-number`.
 */
@Composable
fun MembershipSection(
    member: Member,
    gates: MemberGates,
    onActivity: () -> Unit,
    onExpiry: () -> Unit,
    onClientNumber: () -> Unit,
) {
    val number = member.client_number
    if (number == null && !gates.canSetActivity && !gates.canEditClientNumber) return
    val c = LocalOmniColors.current
    Column(Modifier.fillMaxWidth().testTag("section-membership"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            str(K.MEMBER_ADMIN_SECTION), color = c.text, style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.semantics { heading() },
        )
        if (number != null) {
            Text(str(K.MEMBER_ADMIN_CLIENT_NUMBER_LINE, "number" to number), color = c.text, modifier = Modifier.testTag("member-client-number"))
        }
        if (gates.canSetActivity) {
            OmniButton(
                str(if (member.active) K.MEMBER_ADMIN_DEACTIVATE else K.MEMBER_ADMIN_ACTIVATE), onClick = onActivity,
                variant = ButtonVariant.Secondary,
                modifier = Modifier.testTag(if (member.active) "membership-deactivate" else "membership-activate"),
            )
            OmniButton(str(K.MEMBER_ADMIN_EXPIRY), onClick = onExpiry, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("membership-expiry"))
        }
        if (gates.canEditClientNumber) {
            OmniButton(
                str(K.MEMBER_ADMIN_FIX_CLIENT_NUMBER), onClick = onClientNumber, variant = ButtonVariant.Secondary,
                modifier = Modifier.testTag("membership-client-number"),
            )
        }
    }
}
