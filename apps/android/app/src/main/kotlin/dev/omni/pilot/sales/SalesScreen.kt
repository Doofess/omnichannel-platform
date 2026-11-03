package dev.omni.pilot.sales

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.Segmented
import kotlinx.coroutines.CoroutineScope

private const val TOTALS = "totals"
private const val PRICES = "prices"

/**
 * The Sales section (D328): Monthly totals and Price list as two tabs, each shown only to a role whose [powers] allow it. It
 * opens on the first tab the role may see; a role with neither never reaches the page. [scope] is the app scope, for the price
 * windows' writes.
 * Tags: `sales`, `sales-back`, `sales-tabs` (`sales-tabs-totals`, `sales-tabs-prices`), `sales-prices` (the price list's container) and the tabs' own.
 */
@Composable
fun SalesScreen(
    monthly: MonthlyModel,
    prices: PriceListModel,
    powers: SalesPowers,
    scope: CoroutineScope,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val tabs = buildList {
        if (powers.seesTotals) add(TOTALS)
        if (powers.seesPrices) add(PRICES)
    }
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    val tab = picked?.takeIf { it in tabs } ?: tabs.firstOrNull()
    val labels = mapOf(TOTALS to str(K.SALES_TAB_TOTALS), PRICES to str(K.SALES_TAB_PRICES))
    Screen(title = str(K.SALES_TITLE), modifier = modifier.testTag("sales")) {
        OmniButton(str(K.COMMON_BACK), onClick = onBack, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("sales-back"))
        if (tab != null) {
            Segmented(tabs.map { it to labels.getValue(it) }, selected = tab, onSelect = { picked = it }, testTag = "sales-tabs")
        }
        when (tab) {
            TOTALS -> MonthlyView(monthly)
            PRICES -> PriceListTab(prices, scope, Modifier.testTag("sales-prices"))
        }
    }
}
