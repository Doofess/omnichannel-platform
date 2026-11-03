package dev.omni.pilot.sales

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.model.MonthTotals
import dev.omni.pilot.api.monthlyTotals
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import java.time.Instant
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * What the Monthly totals tab shows: the range [from] to [to] (`YYYY-MM`), the [months] of the last good read newest first,
 * and the [problem] of a range that cannot be asked for. [error] is an errorRef; the rows shown stay (D330).
 */
data class MonthlyState(
    val from: String,
    val to: String,
    val months: List<MonthTotals> = emptyList(),
    val problem: RangeProblem? = null,
    val loaded: Boolean = false,
    val error: String? = null,
)

/**
 * Monthly branch totals (port of `MonthlyTotals.tsx`, D330): the last 12 months to start with, the range stepped month by
 * month. [stepFrom] and [stepTo] only move the range; the screen reads it again with [load] whenever the range changes, so a
 * newer range cancels the read of an older one. A range that is backwards or longer than 24 months sets [MonthlyState.problem]
 * and sends no request. A role without `reports.branch_totals` makes no call. [clock] is the instant the opening range counts from.
 */
class MonthlyModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    clock: () -> Instant,
) {
    private val _state = MutableStateFlow(defaultRange(clock()).let { MonthlyState(from = it.from, to = it.to) })
    val state: StateFlow<MonthlyState> = _state.asStateFlow()

    /** What the acting role may see in the Sales section. */
    val powers: SalesPowers get() = acting.sales

    /** Moves the start of the range by [n] months (negative goes back). The old range's rows go: they are not this range's. */
    fun stepFrom(n: Int) = _state.update { s ->
        val from = addMonths(s.from, n)
        s.copy(from = from, problem = rangeProblem(from, s.to), months = emptyList(), loaded = false, error = null)
    }

    /** Moves the end of the range by [n] months (negative goes back). The old range's rows go: they are not this range's. */
    fun stepTo(n: Int) = _state.update { s ->
        val to = addMonths(s.to, n)
        s.copy(to = to, problem = rangeProblem(s.from, to), months = emptyList(), loaded = false, error = null)
    }

    /**
     * Reads the current range. An answer, or a failure, for a range that is no longer the current one is dropped. A failed
     * read keeps the rows and sets the error; a good one clears it.
     */
    suspend fun load() {
        val asked = _state.value
        if (asked.problem != null) return
        if (!acting.sales.seesTotals) {
            _state.update { it.copy(loaded = true) }
            return
        }
        val from = asked.from
        val to = asked.to
        try {
            val report = api.monthlyTotals(acting.branchId, acting.role, from, to)
            _state.update { s -> if (s.from == from && s.to == to) s.copy(months = newestFirst(report.months), loaded = true, error = null) else s }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { s -> if (s.from == from && s.to == to) s.copy(error = errorRef(e)) else s }
        }
    }
}
