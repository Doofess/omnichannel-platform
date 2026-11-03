package dev.omni.pilot.members

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.PurchaseRow
import dev.omni.pilot.calendar.longDate
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.sales.formatNis
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniCard
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.LocalDate
import kotlinx.coroutines.launch

/**
 * The member's full purchase history (port of `PurchaseHistoryDialog.tsx`, D329) as its own screen, newest first as the server
 * sends it. A row shows the date, the item (`prices.item`; `purchases.freeItem` for a free workout; the kind, size and
 * `purchases.workouts` for an import with no level), the price only when the row carries `price_minor` and the role may read
 * amounts, who sold or gave it (`purchases.imported` when nobody did), the reason of a free workout and the partner of a
 * couples row. Nothing shows for a [Hidden][PurchasesState.Hidden] state.
 * Tags: `purchases-screen`, `purchases-back`, `purchases-failure`, `purchases-retry`, `purchases-empty`, `purchase-<id>`.
 */
@Composable
fun PurchaseHistoryScreen(model: PurchasesModel, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val state by model.state.collectAsState()
    val ctx = LocalStrings.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(model) { model.load() }
    LaunchedEffect(model) { model.watch() }
    Screen(title = str(K.PURCHASES_OPEN), modifier = modifier.testTag("purchases-screen")) {
        OmniButton(str(K.COMMON_BACK), onClick = onBack, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("purchases-back"))
        when (val s = state) {
            PurchasesState.Loading, PurchasesState.Hidden -> Unit
            is PurchasesState.Failed -> {
                Banner(resolveError(s.error, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("purchases-failure"))
                OmniButton(str(K.COMMON_RETRY), onClick = { scope.launch { model.reload() } }, modifier = Modifier.testTag("purchases-retry"))
            }
            is PurchasesState.Loaded -> {
                if (s.history.sales.isEmpty()) MutedText(str(K.PURCHASES_EMPTY), Modifier.testTag("purchases-empty"))
                for (row in s.history.sales) PurchaseRowCard(row, showAmounts = model.powers.seesAmounts)
            }
        }
    }
}

@Composable
private fun PurchaseRowCard(row: PurchaseRow, showAmounts: Boolean) {
    val c = LocalOmniColors.current
    val lang = LocalStrings.current.lang
    val kind = str(if (row.kind.value == "couples") K.SALES_KIND_COUPLES else K.SALES_KIND_PERSONAL)
    val free = row.source.value == "free_workout"
    val level = row.level
    val item = when {
        free -> str(K.PURCHASES_FREE_ITEM, "kind" to kind)
        // An import has no level: the pack size is all the old system recorded.
        level == null -> "$kind · ${row.size} ${str(K.PURCHASES_WORKOUTS)}"
        else -> str(K.PRICES_ITEM, "kind" to kind, "size" to row.size, "level" to level)
    }
    val seller = row.sold_by
    val who = when {
        free -> str(K.PURCHASES_GIVEN_BY, "name" to (seller?.display_name ?: ""))
        seller != null -> str(K.PURCHASES_SOLD_BY, "name" to seller.display_name)
        else -> str(K.PURCHASES_IMPORTED)
    }
    val date = runCatching { LocalDate.parse(row.sold_on) }.getOrNull()
    OmniCard(onClick = null, modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.testTag("purchase-${row.sale_id}")) {
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(item, color = c.text, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                // Only a reply that has the price, for a role that may read it: never a 0 or a blank amount.
                val price = row.price_minor
                if (showAmounts && price != null) Text(formatNis(price, lang), color = c.text, fontWeight = FontWeight.Bold)
            }
            if (date != null) MutedText(longDate(date))
            MutedText(who)
            row.reason?.takeIf { it.isNotEmpty() }?.let { MutedText(str(K.PURCHASES_REASON, "reason" to it)) }
            row.partner?.let { MutedText(str(K.PURCHASES_WITH, "name" to it.display_name)) }
        }
    }
}
