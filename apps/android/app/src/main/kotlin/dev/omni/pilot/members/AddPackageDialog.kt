package dev.omni.pilot.members

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.Icon
import androidx.compose.ui.Alignment
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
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
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.Segmented
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * The add-package window (port of `AddPackageSheet.tsx`, a centred pop-up, D244). [onDone] closes it after a package is
 * added; [onDismiss] closes it without. Tags: `package-dialog`, `package-error`, `package-kind` (and `package-kind-<kind>`),
 * `package-couples-note`, `package-first-trainer`, `package-trainer-<id>`, `package-trainer-error`, `package-count`,
 * `package-date` and its steps, `package-no-expiry`, `package-price`, `package-confirm`.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AddPackageDialog(model: AddPackageModel, member: Member, onDone: () -> Unit, onDismiss: () -> Unit) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val s by model.state.collectAsState()
    val done by model.done.collectAsState()
    val trainerAt = rememberFieldTarget()
    val countAt = rememberFieldTarget()
    val priceAt = rememberFieldTarget()
    val bannerAt = rememberFieldTarget()
    LaunchedEffect(done) { if (done) onDone() }
    // The first field in error, in the order it shows: the trainer, the count, the price.
    LaunchedEffect(s.focusTick) {
        if (s.focusTick > 0) {
            when {
                s.trainerError -> trainerAt.reveal()
                s.countError -> countAt.reveal(focusIt = true)
                s.priceError -> priceAt.reveal(focusIt = true)
            }
        }
    }
    LaunchedEffect(s.error) { if (s.error != null) bannerAt.reveal() }
    OmniDialog(title = str(K.PACKAGES_ADD), onDismiss = onDismiss, dismissEnabled = !s.busy, canDismiss = { !model.state.value.busy }, testTag = "package-dialog") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            s.error?.let {
                Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.fieldTarget(bannerAt).testTag("package-error"))
            }
            if (model.canCouples) {
                MutedText(str(K.PACKAGES_KIND_LABEL))
                Segmented(
                    options = listOf("personal" to str(K.PACKAGE_KIND_PERSONAL), "couples" to str(K.PACKAGE_KIND_COUPLES)),
                    selected = s.kind,
                    onSelect = model::setKind,
                    testTag = "package-kind",
                )
            }
            val partner = member.partner
            if (s.kind == "couples" && partner != null) {
                MutedText(str(K.PACKAGES_COUPLES_NOTE, "name" to partner.display_name), Modifier.testTag("package-couples-note"))
            }
            if (model.needsTrainer) {
                Text(
                    Strings.tAbout(formFor(member.form_of_address), K.PACKAGES_FIRST_TRAINER, ctx),
                    color = c.text, modifier = Modifier.testTag("package-first-trainer"),
                )
                Column(Modifier.fieldTarget(trainerAt), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (p in model.trainers) {
                            ChoiceChip(p.display_name, p.id == s.trainerId, "package-trainer-${p.id}") { model.pickTrainer(p.id) }
                        }
                    }
                    if (s.trainerError) {
                        Text(str(K.REASSIGN_PICK_REQUIRED), color = c.danger, modifier = Modifier.testTag("package-trainer-error"))
                    }
                }
            }
            OmniTextField(
                value = s.count,
                onValueChange = model::setCount,
                label = str(if (s.kind == "counselling") K.PACKAGES_COUNT_COUNSELLING else K.PACKAGES_COUNT_PERSONAL),
                keyboard = KeyboardType.Number,
                error = if (s.countError) str(K.PACKAGES_COUNT_INVALID) else null,
                modifier = Modifier.fieldTarget(countAt, focusable = true).testTag("package-count"),
            )
            ExpiryField(
                value = s.expiry, none = s.noExpiry, onStep = model::stepExpiry, onNone = model::setNoExpiry, prefix = "package",
            )
            OmniTextField(
                value = s.price,
                onValueChange = model::setPrice,
                label = str(K.PACKAGES_PRICE),
                keyboard = KeyboardType.Decimal,
                ltr = true,
                error = if (s.priceError) str(K.PACKAGES_PRICE_INVALID) else null,
                modifier = Modifier.fieldTarget(priceAt, focusable = true).testTag("package-price"),
            )
            OmniButton(
                str(K.PACKAGES_CONFIRM),
                onClick = model::submit,
                busy = s.busy, modifier = Modifier.testTag("package-confirm"),
            )
        }
    }
}

/** A pick chip (at least 48 dp tall); the chosen one is filled and carries a check mark. */
@Composable
internal fun ChoiceChip(label: String, selected: Boolean, tag: String, onClick: () -> Unit) {
    val c = LocalOmniColors.current
    Surface(
        modifier = Modifier.defaultMinSize(minHeight = 48.dp)
            .selectable(selected = selected, role = Role.RadioButton, onClick = onClick)
            .testTag(tag),
        shape = RoundedCornerShape(24.dp),
        color = if (selected) c.accent else c.bg,
        border = BorderStroke(2.dp, if (selected) c.text else c.border),
    ) {
        Row(Modifier.padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            // The mark is a silent icon: the selected semantics already say it, so it is not read aloud twice.
            if (selected) {
                Icon(Icons.Filled.Check, contentDescription = null, tint = c.onAccent, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(6.dp))
            }
            Text(
                label,
                color = if (selected) c.onAccent else c.text,
                fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
            )
        }
    }
}
