package dev.omni.pilot.sales

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.LazyScreen
import dev.omni.pilot.ui.Segmented
import dev.omni.pilot.ui.TitleIcons
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

private const val TOTALS = "totals"
private const val PRICES = "prices"

/**
 * The Sales section (D328): Monthly totals and Price list as two tabs, each shown only to a role whose [powers] allow it. It
 * opens on the first tab the role may see; a role with neither never reaches the page. [scope] is the app scope, for the price
 * windows' writes.
 * Tags: `sales`, `sales-tabs` (`sales-tabs-totals`, `sales-tabs-prices`), `sales-list` (the lazy list), `sales-prices` (the price list's container) and the tabs' own.
 */
@Composable
fun SalesScreen(
    monthly: MonthlyModel,
    prices: PriceListModel,
    powers: SalesPowers,
    scope: CoroutineScope,
    modifier: Modifier = Modifier,
) {
    val tabs = buildList {
        if (powers.seesTotals) add(TOTALS)
        if (powers.seesPrices) add(PRICES)
    }
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    val tab = picked?.takeIf { it in tabs } ?: tabs.firstOrNull()
    val labels = mapOf(TOTALS to str(K.SALES_TAB_TOTALS), PRICES to str(K.SALES_TAB_PRICES))
    val ctx = LocalStrings.current
    val uiScope = rememberCoroutineScope()
    val totals = if (tab == TOTALS) monthlyState(monthly) else null
    LazyScreen(title = str(K.SALES_TITLE), icon = TitleIcons.ReceiptLong, modifier = modifier.testTag("sales"), listTag = "sales-list") {
        if (tab != null) {
            item(key = "tabs") {
                Segmented(tabs.map { it to labels.getValue(it) }, selected = tab, onSelect = { picked = it }, testTag = "sales-tabs")
            }
        }
        if (totals != null) monthlyItems(monthly, totals, ctx, retry = { uiScope.launch { monthly.load() } })
        // The price list stays one item: it is a short list (a few sizes by level) with its own dialog state.
        if (tab == PRICES) item(key = "prices") { PriceListTab(prices, scope, Modifier.testTag("sales-prices")) }
    }
}
