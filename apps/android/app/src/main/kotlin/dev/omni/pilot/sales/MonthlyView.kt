package dev.omni.pilot.sales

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
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniCard
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.launch

/**
 * The Monthly totals tab (D330): From and To month steppers, the total card first, then one card per month, newest first.
 * A range that is backwards or longer than 24 months explains itself and shows no rows. The range is read again whenever it
 * changes. Tags: `sales-monthly`, `sales-from-*` and `sales-to-*` (`-value`, `-back`, `-fwd`), `sales-problem`,
 * `sales-error`, `sales-retry`, `sales-total`, `sales-month-<YYYY-MM>`.
 */
@Composable
fun MonthlyView(vm: MonthlyModel, modifier: Modifier = Modifier) {
    val state by vm.state.collectAsState()
    val ctx = LocalStrings.current
    val uiScope = rememberCoroutineScope()
    LaunchedEffect(vm, state.from, state.to) { vm.load() }
    Column(modifier.fillMaxWidth().testTag("sales-monthly"), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        MonthStepper(str(K.SALES_FROM), state.from, "sales-from", ctx.lang) { vm.stepFrom(it) }
        MonthStepper(str(K.SALES_TO), state.to, "sales-to", ctx.lang) { vm.stepTo(it) }
        when (state.problem) {
            RangeProblem.Order -> Banner(str(K.SALES_RANGE_ORDER), tone = BannerTone.Danger, modifier = Modifier.testTag("sales-problem"))
            RangeProblem.TooLong -> Banner(str(K.SALES_RANGE_TOO_LONG), tone = BannerTone.Danger, modifier = Modifier.testTag("sales-problem"))
            null -> Unit
        }
        if (state.problem == null) {
            state.error?.let { ref ->
                Banner(resolveError(ref, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("sales-error"))
                OmniButton(str(K.COMMON_RETRY), onClick = { uiScope.launch { vm.load() } }, modifier = Modifier.testTag("sales-retry"))
            }
            if (state.loaded) {
                TotalCard(state.months, ctx.lang)
                for (m in state.months) MonthCard(m, ctx.lang)
            }
        }
    }
}

@Composable
private fun MonthStepper(label: String, value: String, tag: String, lang: Lang, onStep: (Int) -> Unit) {
    val c = LocalOmniColors.current
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        MutedText(label)
        Text(formatMonth(value, lang), color = c.text, fontWeight = FontWeight.Bold, modifier = Modifier.testTag("$tag-value"))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OmniButton(str(K.PACKAGES_MONTH_BACK), onClick = { onStep(-1) }, variant = ButtonVariant.Secondary, modifier = Modifier.weight(1f).testTag("$tag-back"))
            OmniButton(str(K.PACKAGES_MONTH_FWD), onClick = { onStep(1) }, variant = ButtonVariant.Secondary, modifier = Modifier.weight(1f).testTag("$tag-fwd"))
        }
    }
}

/** The listed months added up, at the top of the list. */
@Composable
private fun TotalCard(months: List<MonthTotals>, lang: Lang) {
    val sum = sumMonths(months)
    FigureCard(str(K.SALES_TOTAL), sum.personal, sum.couples, sum.free, lang, Modifier.testTag("sales-total"))
}

@Composable
private fun MonthCard(m: MonthTotals, lang: Lang) {
    FigureCard(
        formatMonth(m.month, lang),
        KindSum(m.personal.packages, m.personal.total_minor.toLong()),
        KindSum(m.couples.packages, m.couples.total_minor.toLong()),
        m.free_workouts.personal + m.free_workouts.couples,
        lang,
        Modifier.testTag("sales-month-${m.month}"),
    )
}

/** One title and the five figures: personal and couples packages and shekels, and the free workouts as one number. */
@Composable
private fun FigureCard(title: String, personal: KindSum, couples: KindSum, free: Int, lang: Lang, modifier: Modifier) {
    val c = LocalOmniColors.current
    OmniCard(onClick = null, modifier = modifier.fillMaxWidth().semantics(mergeDescendants = true) {}) {
        Column(
            Modifier.fillMaxWidth().padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(title, color = c.text, fontWeight = FontWeight.Bold)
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
