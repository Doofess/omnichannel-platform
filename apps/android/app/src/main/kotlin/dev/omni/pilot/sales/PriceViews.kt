package dev.omni.pilot.sales

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Edit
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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.PriceEntry
import dev.omni.pilot.members.ChoiceChip
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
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
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** The row a window is open for (null for add), and in which mode. */
private data class Acting(val mode: PriceMode, val entry: PriceEntry?)

/**
 * The Price list tab (D331): the live entries, personal first then couples by size and level, each reading `prices.item` and
 * its price. A role with `price_list.edit` (read from [PriceListModel.powers], never a role name) also gets Add and, on each
 * row, Change and Remove; each opens a centred window. [scope] is the app scope, so a write is announced even if the window
 * has gone. The list is read when the tab opens.
 * Tags: `price-list`, `price-error`, `price-retry`, `price-empty`, `price-row-<id>`, `price-add`, `price-change`, `price-retire`.
 */
@Composable
fun PriceListTab(model: PriceListModel, scope: CoroutineScope, modifier: Modifier = Modifier) {
    val s by model.state.collectAsState()
    val ctx = LocalStrings.current
    val uiScope = rememberCoroutineScope()
    var acting by remember { mutableStateOf<Acting?>(null) }
    LaunchedEffect(model) { model.load() }
    Column(modifier.fillMaxWidth().testTag("price-list"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (model.powers.editsPrices && s.loaded && s.error == null) {
            OmniButton(str(K.PRICES_ADD), onClick = { acting = Acting(PriceMode.Add, null) }, modifier = Modifier.testTag("price-add"), icon = Icons.Filled.Add)
        }
        s.error?.let { ref ->
            Banner(resolveError(ref, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("price-error"))
            OmniButton(str(K.COMMON_RETRY), onClick = { uiScope.launch { model.load() } }, modifier = Modifier.testTag("price-retry"))
        }
        if (s.loaded && s.error == null && s.prices.isEmpty()) MutedText(str(K.PRICES_EMPTY), Modifier.testTag("price-empty"))
        for (p in s.prices) {
            PriceRow(p, ctx.lang, editable = model.powers.editsPrices, onChange = { acting = Acting(PriceMode.Change, p) }, onRetire = { acting = Acting(PriceMode.Retire, p) })
        }
    }
    acting?.let { a ->
        val window = remember(a) { model.window(a.mode, a.entry, scope) }
        PriceDialog(window, onDone = { acting = null }, onDismiss = { acting = null })
    }
}

@Composable
private fun PriceRow(p: PriceEntry, lang: Lang, editable: Boolean, onChange: () -> Unit, onRetire: () -> Unit) {
    val c = LocalOmniColors.current
    OmniCard(onClick = null, modifier = Modifier.fillMaxWidth().testTag("price-row-${p.price_id}")) {
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(itemText(p.kind.value, p.size, p.level), color = c.text, modifier = Modifier.weight(1f))
                Text(formatNis(p.price_minor, lang), color = c.text, fontWeight = FontWeight.Bold)
            }
            if (editable) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OmniButton(str(K.PRICES_CHANGE), onClick = onChange, variant = ButtonVariant.Secondary, modifier = Modifier.weight(1f).testTag("price-change"), icon = Icons.Filled.Edit)
                    OmniButton(str(K.PRICES_RETIRE), onClick = onRetire, variant = ButtonVariant.Quiet, modifier = Modifier.weight(1f).testTag("price-retire"))
                }
            }
        }
    }
}

/** "Personal, pack of 12, level 2": `prices.item` with the kind's own words. */
@Composable
private fun itemText(kind: String, size: Int, level: Int): String =
    str(K.PRICES_ITEM, "kind" to str(if (kind == "couples") K.SALES_KIND_COUPLES else K.SALES_KIND_PERSONAL), "size" to size, "level" to level)

/**
 * The centred window that adds, changes or removes a price list entry (D331, D278): the form, then the confirmation that
 * shows what will change, then the send. [onDone] closes it after the write; [onDismiss] closes it without. Add shows the
 * kind (personal or couples), the size (1, 6, 12, 24, 48) and the level (1-9) as chips, with `prices.takenHint` and Continue
 * off while the triple is live; change and remove name the entry; remove has no price.
 * Tags: `price-dialog`, `price-error`, `price-kind-<k>`, `price-size-<n>`, `price-level-<n>`, `price-taken`, `price-item`,
 * `price-price`, `price-reason`, `price-cancel`, `price-next`, `price-summary`, `price-back`, `price-confirm`.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun PriceDialog(model: PriceWindowModel, onDone: () -> Unit, onDismiss: () -> Unit) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val s by model.state.collectAsState()
    LaunchedEffect(s.done) { if (s.done != null) onDone() }
    val mode = model.mode
    val title = when (mode) {
        PriceMode.Add -> K.PRICES_ADD_TITLE
        PriceMode.Change -> K.PRICES_CHANGE_TITLE
        PriceMode.Retire -> K.PRICES_RETIRE_TITLE
    }
    OmniDialog(title = str(title), onDismiss = onDismiss, dismissEnabled = !s.busy, canDismiss = { !model.state.value.busy }, testTag = "price-dialog") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            s.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("price-error")) }
            if (s.confirming) {
                Text(summaryText(model, s), color = c.text, modifier = Modifier.testTag("price-summary"))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OmniButton(
                        str(K.PRICES_BACK), onClick = model::back, variant = ButtonVariant.Secondary, enabled = !s.busy,
                        modifier = Modifier.weight(1f).testTag("price-back"),
                    )
                    OmniButton(
                        str(K.PRICES_CONFIRM), onClick = model::confirm, busy = s.busy, enabled = !s.closed,
                        modifier = Modifier.weight(1f).testTag("price-confirm"),
                    )
                }
            } else {
                if (mode == PriceMode.Add) {
                    MutedText(str(K.PRICES_KIND))
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (k in listOf("personal", "couples")) {
                            val label = str(if (k == "couples") K.SALES_KIND_COUPLES else K.SALES_KIND_PERSONAL)
                            ChoiceChip(label, s.kind == k, "price-kind-$k") { model.setKind(k) }
                        }
                    }
                    MutedText(str(K.PRICES_SIZE))
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (n in PRICE_SIZES) ChoiceChip(n.toString(), s.size == n, "price-size-$n") { model.setSize(n) }
                    }
                    MutedText(str(K.PRICES_LEVEL))
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (n in PRICE_LEVELS) ChoiceChip(n.toString(), s.level == n, "price-level-$n") { model.setLevel(n) }
                    }
                    if (s.taken) Text(str(K.PRICES_TAKEN_HINT), color = c.danger, modifier = Modifier.testTag("price-taken"))
                } else {
                    s.entry?.let { Text(itemText(it.kind.value, it.size, it.level), color = c.text, modifier = Modifier.testTag("price-item")) }
                }
                if (mode != PriceMode.Retire) {
                    OmniTextField(
                        value = s.price, onValueChange = model::setPrice, label = str(K.PRICES_PRICE),
                        keyboard = KeyboardType.Decimal, ltr = true,
                        error = if (s.priceError) str(K.PRICES_PRICE_INVALID) else null,
                        modifier = Modifier.testTag("price-price"),
                    )
                }
                OmniTextField(
                    value = s.reason, onValueChange = model::setReason, label = str(K.PRICES_REASON),
                    multiline = true, maxLength = 500,
                    error = if (s.reasonError) str(K.PRICES_REASON_REQUIRED) else null,
                    modifier = Modifier.testTag("price-reason"),
                )
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OmniButton(str(K.COMMON_CANCEL), onClick = onDismiss, variant = ButtonVariant.Secondary, modifier = Modifier.weight(1f).testTag("price-cancel"))
                    OmniButton(str(K.PRICES_NEXT), onClick = model::next, enabled = !s.taken, modifier = Modifier.weight(1f).testTag("price-next"))
                }
            }
        }
    }
}

/** What the confirmation says: old to new for a change, the new entry for an add, the removal for a remove. */
@Composable
private fun summaryText(model: PriceWindowModel, s: PriceWindowState): String {
    val lang = LocalStrings.current.lang
    val minor = parseNis(s.price) ?: 0
    return when (model.mode) {
        PriceMode.Add -> str(K.PRICES_CONFIRM_ADD, "item" to itemText(s.kind, s.size, s.level), "price" to formatNis(minor, lang))
        PriceMode.Change -> {
            val e = s.entry
            str(
                K.PRICES_CONFIRM_CHANGE,
                "item" to if (e != null) itemText(e.kind.value, e.size, e.level) else "",
                "old" to formatNis(e?.price_minor ?: 0, lang), "new" to formatNis(minor, lang),
            )
        }
        PriceMode.Retire -> {
            val e = s.entry
            str(K.PRICES_CONFIRM_RETIRE, "item" to if (e != null) itemText(e.kind.value, e.size, e.level) else "")
        }
    }
}
