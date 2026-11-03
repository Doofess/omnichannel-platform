package dev.omni.pilot.sales

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.model.PriceEntry
import dev.omni.pilot.api.priceList
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** The live [prices], personal first then couples by size and level, from the last good read. [error] is an errorRef; the rows shown stay. */
data class PriceListState(
    val prices: List<PriceEntry> = emptyList(),
    val loaded: Boolean = false,
    val error: String? = null,
)

/**
 * The Price list tab (port of `PriceListTab.tsx`, D331): the live entries, read for a role with `price_list.read` or
 * `price_list.edit` (any other makes no call). The role with `price_list.edit` ([powers]) also gets the windows, made by
 * [window]; each reads this list again through [reload] when it needs the winner's row.
 */
class PriceListModel(
    private val api: ApiClient,
    private val acting: ActingContext,
) {
    private val _state = MutableStateFlow(PriceListState())
    val state: StateFlow<PriceListState> = _state.asStateFlow()

    /** What the acting role may do in the Sales section. */
    val powers: SalesPowers get() = acting.sales

    /** Counts the reads, so an answer that is no longer the newest one is dropped. */
    private val reads = AtomicInteger()

    /** Reads the list. A failed read keeps the rows and sets the error; a good one clears it. */
    suspend fun load() {
        if (!acting.sales.seesPrices) {
            _state.update { it.copy(loaded = true) }
            return
        }
        try {
            reload()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // The error is already in the state.
        }
    }

    /** Reads the list and returns it sorted. Throws what the call throws, after keeping the rows and setting the error. */
    suspend fun reload(): List<PriceEntry> {
        val n = reads.incrementAndGet()
        try {
            val sorted = sortPrices(api.priceList(acting.branchId, acting.role).prices)
            if (n == reads.get()) _state.update { it.copy(prices = sorted, loaded = true, error = null) }
            return sorted
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (n == reads.get()) _state.update { it.copy(error = errorRef(e)) }
            throw e
        }
    }

    /**
     * The window for [mode], over [entry] (the row as last read; null for add). [scope] is the app scope, so a write is
     * announced even if the window has gone.
     */
    fun window(mode: PriceMode, entry: PriceEntry?, scope: CoroutineScope): PriceWindowModel =
        PriceWindowModel(api, acting, scope, mode, { entry }, { _state.value.prices }, ::reload)
}
