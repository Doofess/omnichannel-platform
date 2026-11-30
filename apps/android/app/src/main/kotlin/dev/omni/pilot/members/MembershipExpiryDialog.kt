package dev.omni.pilot.members

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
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
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.fieldTarget
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.rememberFieldTarget
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * The membership-expiry window (plan 38, D213; port of `MembershipExpiryDialog.tsx`, a centred pop-up): a date from today
 * onward or none (the `packages.noExpiry` switch), the note that the day counts through its end, and a required reason.
 * [onDone] closes it after the write; [onDismiss] closes it without.
 * Tags: `expiry-dialog`, `expiry-error`, `expiry-date` and its steps, `expiry-no-expiry`, `expiry-date-error`, `expiry-hint`,
 * `expiry-reason`, `expiry-confirm`.
 */
@Composable
fun MembershipExpiryDialog(model: MembershipExpiryModel, member: Member, onDone: () -> Unit, onDismiss: () -> Unit) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val s by model.state.collectAsState()
    val done by model.done.collectAsState()
    val dateAt = rememberFieldTarget()
    val reasonAt = rememberFieldTarget()
    val bannerAt = rememberFieldTarget()
    LaunchedEffect(done) { if (done) onDone() }
    // The first field in error, in the order it shows: the date, then the reason.
    LaunchedEffect(s.focusTick) {
        if (s.focusTick > 0) {
            when {
                s.dateError -> dateAt.reveal()
                s.reasonError -> reasonAt.reveal(focusIt = true)
            }
        }
    }
    LaunchedEffect(s.error) { if (s.error != null) bannerAt.reveal() }
    OmniDialog(
        title = str(K.MEMBER_ADMIN_EXPIRY_TITLE, "name" to member.display_name), onDismiss = onDismiss, dismissEnabled = !s.busy,
        canDismiss = { !model.state.value.busy }, testTag = "expiry-dialog",
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            s.error?.let {
                Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.fieldTarget(bannerAt).testTag("expiry-error"))
            }
            Column(Modifier.fieldTarget(dateAt), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                ExpiryField(value = s.date, none = s.none, onStep = model::step, onNone = model::setNone, prefix = "expiry")
                if (s.dateError) Text(str(K.MEMBER_ADMIN_EXPIRY_PAST), color = c.danger, modifier = Modifier.testTag("expiry-date-error"))
            }
            if (!s.none) MutedText(str(K.MEMBER_ADMIN_EXPIRY_HINT), Modifier.testTag("expiry-hint"))
            OmniTextField(
                value = s.reason,
                onValueChange = model::setReason,
                label = str(K.STAFF_REASON),
                error = if (s.reasonError) str(K.COMMON_REASON_REQUIRED) else null,
                multiline = true, maxLength = 500,
                modifier = Modifier.fieldTarget(reasonAt, focusable = true).testTag("expiry-reason"), required = true,
            )
            OmniButton(str(K.STAFF_CONFIRM), onClick = model::submit, busy = s.busy, modifier = Modifier.testTag("expiry-confirm"))
        }
    }
}
