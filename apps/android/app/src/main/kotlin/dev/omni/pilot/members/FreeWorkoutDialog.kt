package dev.omni.pilot.members

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.fieldTarget
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.rememberFieldTarget
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * The free-workout window (port of `FreeWorkoutDialog.tsx`, D308, a centred pop-up): the kind (couples only while [member] has
 * a partner), a required reason and, for a giver, an optional expiry. A giver's button opens a second centred window naming
 * the member, or both partners, before anything is sent; an asker's button sends the request. [onDone] closes it after the
 * write; [onDismiss] closes it without.
 * Tags: `free-dialog`, `free-error`, `free-kind-personal`, `free-kind-couples`, `free-reason`, `free-date` and its steps,
 * `free-no-expiry`, `free-expiry-error`, `free-submit`; the confirmation is `free-confirm-dialog`, `free-confirm-error`,
 * `free-confirm-body`, `free-confirm`.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun FreeWorkoutDialog(model: FreeWorkoutModel, member: Member, onDone: () -> Unit, onDismiss: () -> Unit) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val s by model.state.collectAsState()
    val done by model.done.collectAsState()
    val reasonAt = rememberFieldTarget()
    val expiryAt = rememberFieldTarget()
    LaunchedEffect(done) { if (done) onDone() }
    LaunchedEffect(s.focusTick) {
        if (s.focusTick > 0) {
            if (s.reasonError) reasonAt.reveal(focusIt = true) else if (s.expiryError) expiryAt.reveal()
        }
    }
    val partner = member.partner
    val couples = s.kind == "couples" && partner != null
    if (model.gives && s.confirming) {
        OmniDialog(
            title = str(K.FREE_CONFIRM_TITLE), onDismiss = model::dismissConfirming, dismissEnabled = !s.busy,
            canDismiss = { !model.state.value.busy }, testTag = "free-confirm-dialog",
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                s.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("free-confirm-error")) }
                Text(
                    if (couples && partner != null) str(K.FREE_CONFIRM_BODY_COUPLES, "a" to member.display_name, "b" to partner.display_name)
                    else str(K.FREE_CONFIRM_BODY, "name" to member.display_name),
                    color = c.text, modifier = Modifier.testTag("free-confirm-body"),
                )
                OmniButton(str(K.FREE_CONFIRM), onClick = model::confirm, busy = s.busy, modifier = Modifier.testTag("free-confirm"))
            }
        }
        return
    }
    OmniDialog(
        title = str(if (model.gives) K.FREE_GIVE_TITLE else K.FREE_ASK_TITLE), onDismiss = onDismiss, dismissEnabled = !s.busy,
        canDismiss = { !model.state.value.busy }, testTag = "free-dialog",
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            s.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("free-error")) }
            if (model.canCouples) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    ChoiceChip(str(K.FREE_KIND_PERSONAL), s.kind == "personal", "free-kind-personal") { model.setKind("personal") }
                    ChoiceChip(str(K.FREE_KIND_COUPLES), s.kind == "couples", "free-kind-couples") { model.setKind("couples") }
                }
            }
            OmniTextField(
                value = s.reason,
                onValueChange = model::setReason,
                label = str(K.APPOINTMENTS_REASON),
                error = if (s.reasonError) str(K.COMMON_REASON_REQUIRED) else null,
                modifier = Modifier.fieldTarget(reasonAt, focusable = true).testTag("free-reason"), required = true,
            )
            if (model.gives) {
                ExpiryField(
                    value = s.expiresOn ?: model.minDate, none = s.noExpiry, onStep = model::stepExpiry, onNone = model::setNoExpiry,
                    prefix = "free", modifier = Modifier.fieldTarget(expiryAt),
                )
                if (s.expiryError) Text(str(K.PACKAGES_EXPIRY_PAST), color = c.danger, modifier = Modifier.testTag("free-expiry-error"))
            }
            OmniButton(
                str(if (model.gives) K.FREE_CONFIRM else K.FREE_SEND), onClick = model::submit, busy = s.busy,
                variant = ButtonVariant.Primary, modifier = Modifier.testTag("free-submit"),
            )
        }
    }
}
