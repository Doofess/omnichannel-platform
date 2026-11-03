package dev.omni.pilot.members

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.PurchaseHistory
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.sales.SalesPowers
import dev.omni.pilot.sales.formatNis
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.launch

/**
 * The member page's purchase totals (port of `PurchasesSummary.tsx`, D329): personal and couples rows with packages, workouts
 * and, when the reply carries it, NIS; the free-workout counts (hidden when both are 0); and a button to the full history.
 * [Hidden][PurchasesState.Hidden] (no `history.read_counts`, or a FORBIDDEN answer) renders nothing: no section, no button, no
 * banner. The amount column needs [powers]' `seesAmounts` and a reply that has amounts: the server leaves every NIS key out for
 * a trainer, and a missing amount is never printed as 0. Another failure shows the text with a retry.
 * Tags: `section-purchases`, `purchases-amount-header`, `purchases-row-personal`, `purchases-row-couples`, `purchases-free`,
 * `member-purchases`, `purchases-failure`, `purchases-retry`.
 */
@Composable
fun PurchasesSummary(model: PurchasesModel, powers: SalesPowers, onOpen: () -> Unit, modifier: Modifier = Modifier) {
    val state by model.state.collectAsState()
    val scope = rememberCoroutineScope()
    when (val s = state) {
        PurchasesState.Loading, PurchasesState.Hidden -> Unit
        is PurchasesState.Failed -> Column(modifier.fillMaxWidth().testTag("purchases-failure"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Banner(resolveError(s.error, LocalStrings.current), tone = BannerTone.Danger)
            OmniButton(str(K.COMMON_RETRY), onClick = { scope.launch { model.reload() } }, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("purchases-retry"))
        }
        is PurchasesState.Loaded -> Totals(s.history, powers, onOpen, modifier)
    }
}

@Composable
private fun Totals(history: PurchaseHistory, powers: SalesPowers, onOpen: () -> Unit, modifier: Modifier) {
    val c = LocalOmniColors.current
    val lang = LocalStrings.current.lang
    val t = history.totals
    val amounts = powers.seesAmounts && (t.personal.total_minor != null || t.couples.total_minor != null)
    val free = t.free_workouts
    Column(modifier.fillMaxWidth().testTag("section-purchases"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(str(K.PURCHASES_TITLE), color = c.text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.semantics { heading() })
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("", Modifier.weight(1.2f))
            Text(str(K.PURCHASES_PACKAGES), Modifier.weight(1f), color = c.muted, style = MaterialTheme.typography.labelMedium)
            Text(str(K.PURCHASES_WORKOUTS), Modifier.weight(1f), color = c.muted, style = MaterialTheme.typography.labelMedium)
            if (amounts) Text(str(K.PURCHASES_AMOUNT), Modifier.weight(1.4f).testTag("purchases-amount-header"), color = c.muted, style = MaterialTheme.typography.labelMedium)
        }
        for ((key, label, totals) in listOf(
            Triple("personal", str(K.SALES_KIND_PERSONAL), t.personal),
            Triple("couples", str(K.SALES_KIND_COUPLES), t.couples),
        )) {
            Row(
                Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.testTag("purchases-row-$key"),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(label, Modifier.weight(1.2f), color = c.text, fontWeight = FontWeight.Bold)
                Text(totals.packages.toString(), Modifier.weight(1f), color = c.text)
                Text(totals.workouts.toString(), Modifier.weight(1f), color = c.text)
                if (amounts) {
                    // The key is left out for a role that may not read amounts: nothing is printed, never a 0.
                    Text(totals.total_minor?.let { formatNis(it, lang) } ?: "", Modifier.weight(1.4f), color = c.text)
                }
            }
        }
        if (free.personal + free.couples > 0) {
            MutedText(str(K.PURCHASES_FREE_COUNTS, "personal" to free.personal, "couples" to free.couples), Modifier.testTag("purchases-free"))
        }
        OmniButton(str(K.PURCHASES_OPEN), onClick = onOpen, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("member-purchases"))
    }
}
