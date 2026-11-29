package dev.omni.pilot.members

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.PriceEntry
import dev.omni.pilot.appointments.staff.MemberSearch
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.strings.formFor
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.RequiredLabel
import dev.omni.pilot.ui.Segmented
import dev.omni.pilot.ui.fieldTarget
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.rememberFieldTarget
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.text.NumberFormat
import java.util.Locale
import kotlinx.coroutines.launch

/**
 * The add-package window (port of `AddPackageSheet.tsx`, a centred pop-up, D244). [onDone] closes it after a package is
 * added; [onDismiss] closes it without. A couples sale to an unlinked member picks the partner to link (the `member-*`
 * tags of [MemberSearch]); a press with one opens a second centred window naming both (D278, D316) in its place:
 * `package-link-dialog`, `package-link-summary`, `package-link-error`, `package-link-confirm`.
 * Tags: `package-dialog`, `package-error`, `package-kind` (and `package-kind-<kind>`),
 * `package-couples-note`, `package-partner-note`, `package-partner-error`, `package-first-trainer`, `package-trainer-<id>`, `package-trainer-error`, `package-count`,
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
    val priceChoiceAt = rememberFieldTarget()
    val partnerAt = rememberFieldTarget()
    val scope = rememberCoroutineScope()
    val search by model.partners.state.collectAsState()
    LaunchedEffect(done) { if (done) onDone() }
    // Only personal and couples sell from the list; counselling never reads it (a failed read would show a stray banner).
    LaunchedEffect(s.kind) { if (s.kind != "counselling") model.loadPrices() }
    // The candidates of the sale's partner picker, read when the couples kind is chosen for an unlinked member.
    LaunchedEffect(s.kind) { if (model.needsPartner) model.partnerTrainerId?.let { model.partners.first(it) } }
    // The first field in error, in the order it shows: the partner, the trainer, the count, the price.
    LaunchedEffect(s.focusTick) {
        if (s.focusTick > 0) {
            when {
                s.partnerError -> partnerAt.reveal()
                s.trainerError -> trainerAt.reveal()
                s.priceChoiceError -> priceChoiceAt.reveal()
                s.countError -> countAt.reveal(focusIt = true)
                s.priceError -> priceAt.reveal(focusIt = true)
            }
        }
    }
    LaunchedEffect(s.error) { if (s.error != null) bannerAt.reveal() }
    val picked = s.partner
    if (s.linkWindow && picked != null && model.needsPartner) {
        OmniDialog(title = str(K.PARTNER_LINK_TITLE), onDismiss = model::dismissLinkWindow, dismissEnabled = !s.busy, canDismiss = { !model.state.value.busy }, testTag = "package-link-dialog") {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                s.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("package-link-error")) }
                Text(
                    str(K.PARTNER_SUMMARY, "a" to member.display_name, "b" to picked.display_name), color = c.text,
                    modifier = Modifier.testTag("package-link-summary"),
                )
                OmniButton(str(K.PARTNER_CONFIRM), onClick = model::submit, busy = s.busy, modifier = Modifier.testTag("package-link-confirm"))
            }
        }
        return
    }
    OmniDialog(title = str(K.PACKAGES_ADD_TITLE), onDismiss = onDismiss, dismissEnabled = !s.busy, canDismiss = { !model.state.value.busy }, testTag = "package-dialog") {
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
            val trainerId = model.partnerTrainerId
            if (s.kind == "couples" && partner == null && trainerId != null) {
                Column(Modifier.fieldTarget(partnerAt), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    MutedText(str(K.PARTNER_SAME_TRAINER), Modifier.testTag("package-partner-note"))
                    MemberSearch(
                        required = true,
                        text = search.text,
                        results = search.results,
                        searched = search.searched,
                        error = search.error,
                        onSearch = { text -> scope.launch { model.partners.search(text, trainerId) } },
                        onPick = model::pickPartner,
                        disabledReason = { m -> partnerBlockReason(m, member) },
                        selectedId = s.partner?.id,
                    )
                    if (s.partnerError) {
                        Text(str(K.PARTNER_CHOOSE), color = c.danger, modifier = Modifier.testTag("package-partner-error"))
                    }
                }
            }
            if (model.needsTrainer) {
                RequiredLabel(
                    Strings.tAbout(formFor(member.form_of_address), K.PACKAGES_FIRST_TRAINER, ctx),
                    required = true, modifier = Modifier.testTag("package-first-trainer"), style = LocalTextStyle.current,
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
            if (s.kind == "counselling") {
                OmniTextField(
                    value = s.count,
                    onValueChange = model::setCount,
                    label = str(if (s.kind == "counselling") K.PACKAGES_COUNT_COUNSELLING else K.PACKAGES_COUNT_PERSONAL),
                    keyboard = KeyboardType.Number,
                    error = if (s.countError) str(K.PACKAGES_COUNT_INVALID) else null,
                    modifier = Modifier.fieldTarget(countAt, focusable = true).testTag("package-count"), required = true,
                )
            } else {
                PriceChoice(s, model, Modifier.fieldTarget(priceChoiceAt))
            }
            ExpiryField(
                value = s.expiry, none = s.noExpiry, onStep = model::stepExpiry, onNone = model::setNoExpiry, prefix = "package",
            )
            if (s.kind == "counselling") {
                OmniTextField(
                    value = s.price,
                    onValueChange = model::setPrice,
                    label = str(K.PACKAGES_PRICE),
                    keyboard = KeyboardType.Decimal,
                    ltr = true,
                    error = if (s.priceError) str(K.PACKAGES_PRICE_INVALID) else null,
                    modifier = Modifier.fieldTarget(priceAt, focusable = true).testTag("package-price"),
                )
            }
            OmniButton(
                str(K.PACKAGES_CONFIRM),
                onClick = model::submit,
                busy = s.busy,
                // nothing to sell when the list has no live entry of this kind
                enabled = s.kind == "counselling" || s.kindPrices?.isEmpty() != true,
                modifier = Modifier.testTag("package-confirm"),
            )
        }
    }
}

/** The live entries of the chosen kind as one choice (D294); disabled while loading, a note when there are none. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PriceChoice(s: AddPackageState, model: AddPackageModel, modifier: Modifier) {
    val c = LocalOmniColors.current
    val lang = LocalStrings.current.lang
    val entries = s.kindPrices
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        RequiredLabel(str(K.PACKAGES_PRICE_LIST_LABEL), required = true, modifier = Modifier.testTag("package-price-label"), style = MaterialTheme.typography.bodyMedium, color = c.muted)
        when {
            entries == null && s.pricesLoading -> MutedText(str(K.PACKAGES_CHOOSE_PRICE), Modifier.testTag("package-price-loading"))
            entries == null -> Unit
            entries.isEmpty() -> Text(str(K.PACKAGES_NO_PRICES), color = c.text, modifier = Modifier.testTag("package-no-prices"))
            else -> FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for (p in entries) {
                    ChoiceChip(priceLabel(p, lang), p.price_id == s.priceId, "package-price-${p.price_id}") { model.pickPrice(p.price_id) }
                }
            }
        }
        if (s.priceChoiceError && !entries.isNullOrEmpty()) {
            Text(str(K.PACKAGES_CHOOSE_PRICE), color = c.danger, modifier = Modifier.testTag("package-price-error"))
        }
    }
}

/** The option text: size, level and the price in shekels from agorot, grouped like the app's other amounts. */
private fun priceLabelAmount(minor: Int, lang: Lang): String =
    NumberFormat.getNumberInstance(Locale.forLanguageTag(if (lang == Lang.he) "he-IL" else "en-IL")).apply {
        maximumFractionDigits = 2
    }.format(minor / 100.0)

@Composable
private fun priceLabel(p: PriceEntry, lang: Lang): String =
    str(K.PACKAGES_PRICE_OPTION, "size" to p.size, "level" to p.level, "price" to priceLabelAmount(p.price_minor, lang))
