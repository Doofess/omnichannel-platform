package dev.omni.pilot.sales

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.MonthTotals
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.DateField
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniCard
import dev.omni.pilot.ui.OmniDatePickerDialog
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * Reads the Monthly totals state and reads the range again whenever it changes. Called while the tab is shown, outside the
 * lazy list, so the read does not depend on which items are composed.
 */
@Composable
fun monthlyState(vm: MonthlyModel): MonthlyState {
    val state by vm.state.collectAsState()
    LaunchedEffect(vm, state.from, state.to) { vm.load() }
    return state
}

/**
 * The Monthly totals tab (D330, D518) as items of a [dev.omni.pilot.ui.LazyScreen]: the From and To date fields on one row (a
 * tap opens the calendar window), the total card, then one card per month, newest first, each keyed by its month; a month the
 * range cuts says which days it counts. A range that is backwards or touches more than 24 months explains itself and shows no
 * rows. Tags: `sales-monthly` (the row), `sales-from-field` and `sales-to-field`, `date-picker`, `sales-problem`,
 * `sales-error`, `sales-retry`, `sales-total`, `sales-month-<YYYY-MM>` and, on a cut month, `sales-month-<YYYY-MM>-days`.
 */
fun LazyListScope.monthlyItems(vm: MonthlyModel, state: MonthlyState, ctx: StringContext, retry: () -> Unit) {
    item(key = "range") { RangeFields(vm, state) }
    state.problem?.let { problem ->
        item(key = "problem") {
            val text = if (problem == RangeProblem.Order) str(K.SALES_RANGE_ORDER) else str(K.SALES_RANGE_TOO_LONG)
            Banner(text, tone = BannerTone.Danger, modifier = Modifier.testTag("sales-problem"))
        }
    }
    if (state.problem == null) {
        state.error?.let { ref ->
            item(key = "error") { Banner(resolveError(ref, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("sales-error")) }
            item(key = "retry") { OmniButton(str(K.COMMON_RETRY), onClick = retry, modifier = Modifier.testTag("sales-retry")) }
        }
        if (state.loaded) {
            item(key = "total") { TotalCard(state.months, ctx.lang) }
            items(state.months, key = { it.month }) { m -> MonthCard(m, monthCoverage(m.month, state.from, state.to), ctx.lang) }
        }
    }
}

/** Which of the two fields has its calendar window open. */
private enum class Picking { From, To }

/** From and To side by side, each half the row (From at the start side). The calendar window opens over the field that was tapped. */
@Composable
private fun RangeFields(vm: MonthlyModel, state: MonthlyState) {
    var picking by rememberSaveable { mutableStateOf<Picking?>(null) }
    Row(Modifier.fillMaxWidth().testTag("sales-monthly"), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        DateField(str(K.SALES_FROM), state.from, onClick = { picking = Picking.From }, modifier = Modifier.weight(1f).testTag("sales-from-field"))
        DateField(str(K.SALES_TO), state.to, onClick = { picking = Picking.To }, modifier = Modifier.weight(1f).testTag("sales-to-field"))
    }
    when (picking) {
        Picking.From -> {
            val bounds = fromBounds(state.to)
            OmniDatePickerDialog(
                title = str(K.SALES_FROM), start = state.from, min = bounds.from, max = bounds.to,
                onChoose = { vm.setFrom(it); picking = null }, onDismiss = { picking = null },
            )
        }
        Picking.To -> {
            val bounds = toBounds(state.from, vm.today())
            OmniDatePickerDialog(
                title = str(K.SALES_TO), start = state.to, min = bounds.from, max = bounds.to,
                onChoose = { vm.setTo(it); picking = null }, onDismiss = { picking = null },
            )
        }
        null -> Unit
    }
}

/** The listed months added up, at the top of the list. */
@Composable
private fun TotalCard(months: List<MonthTotals>, lang: Lang) {
    val sum = sumMonths(months)
    FigureCard(str(K.SALES_TOTAL), sum.personal, sum.couples, sum.free, lang, Modifier.testTag("sales-total"))
}

/** A month's card; [coverage] is the days the range counts of a month it cuts, null for a whole month. */
@Composable
private fun MonthCard(m: MonthTotals, coverage: DayRange?, lang: Lang) {
    FigureCard(
        formatMonth(m.month, lang),
        KindSum(m.personal.packages, m.personal.total_minor.toLong()),
        KindSum(m.couples.packages, m.couples.total_minor.toLong()),
        m.free_workouts.personal + m.free_workouts.couples,
        lang,
        Modifier.testTag("sales-month-${m.month}"),
        days = coverage?.let { formatCoverage(it.from, it.to) },
        daysTag = "sales-month-${m.month}-days",
    )
}

/**
 * One title and the five figures: personal and couples packages and shekels, and the free workouts as one number. [days], when
 * given, is the coverage line under the title (muted, digits left to right in both languages).
 */
@Composable
private fun FigureCard(title: String, personal: KindSum, couples: KindSum, free: Int, lang: Lang, modifier: Modifier, days: String? = null, daysTag: String = "") {
    val c = LocalOmniColors.current
    OmniCard(onClick = null, modifier = modifier.fillMaxWidth().semantics(mergeDescendants = true) {}) {
        Column(
            Modifier.fillMaxWidth().padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(title, color = c.text, fontWeight = FontWeight.Bold)
            if (days != null) MutedText(isolate(days), Modifier.testTag(daysTag))
            Figure(str(K.SALES_PERSONAL_PACKAGES), personal.packages.toString())
            Figure(str(K.SALES_PERSONAL_AMOUNT), formatNis(personal.totalMinor, lang))
            Figure(str(K.SALES_COUPLES_PACKAGES), couples.packages.toString())
            Figure(str(K.SALES_COUPLES_AMOUNT), formatNis(couples.totalMinor, lang))
            Figure(str(K.SALES_FREE_WORKOUTS), free.toString())
        }
    }
}

@Composable
private fun Figure(label: String, value: String) {
    val c = LocalOmniColors.current
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        MutedText(label)
        Text(value, color = c.text)
    }
}
