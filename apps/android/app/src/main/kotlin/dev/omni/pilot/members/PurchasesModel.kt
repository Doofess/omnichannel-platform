package dev.omni.pilot.members

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.model.PurchaseHistory
import dev.omni.pilot.api.purchases
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.sales.SalesPowers
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.flow.filter

/**
 * What a member's purchases show (D329). [Hidden] is a role without `history.read_counts` (no call is made) or a `FORBIDDEN`
 * answer (a trainer opening a member who is not their trainee): nothing shows, no banner and no button. [Failed.error] is an
 * errorRef.
 */
sealed interface PurchasesState {
    data object Loading : PurchasesState

    data object Hidden : PurchasesState

    data class Failed(val error: String) : PurchasesState

    data class Loaded(val history: PurchaseHistory) : PurchasesState
}

/**
 * A member's purchase totals and history (port of `usePurchases.ts`). The gate is the acting role's `history.read_counts`,
 * never a role name. The reply is carried as the server sent it: for a trainer it has no `total_minor` and no `price_minor`,
 * and the views print an amount only when the key is there. [load] reads once, and again only when a change for this member
 * was announced since or the last read failed; [watch] reads again whenever this member changes.
 */
class PurchasesModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val memberId: String,
) {
    private val _state = MutableStateFlow<PurchasesState>(if (acting.sales.seesHistory) PurchasesState.Loading else PurchasesState.Hidden)
    val state: StateFlow<PurchasesState> = _state.asStateFlow()
    private val gen = AtomicInteger()

    /** What the acting role may see (`seesAmounts` decides whether a price line shows at all). */
    val powers: SalesPowers get() = acting.sales

    @Volatile private var readOk = false

    @Volatile private var seen = 0L

    /** Reads when nothing good was read yet or a member write was announced since. */
    suspend fun load() {
        if (readOk && seen == MemberChanges.version.value) return
        reload()
    }

    /** Reads now. The newest call wins; a failure keeps nothing of the old reply, a good read clears it. */
    suspend fun reload() {
        if (!acting.sales.seesHistory) {
            _state.value = PurchasesState.Hidden
            return
        }
        val mine = gen.incrementAndGet()
        // The count before the read: a write that lands during it is read again next time.
        val version = MemberChanges.version.value
        try {
            val history = api.purchases(acting.branchId, acting.role, memberId)
            if (mine != gen.get()) return
            _state.value = PurchasesState.Loaded(history)
            readOk = true
            seen = version
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (mine != gen.get()) return
            readOk = false
            _state.value = if (e is ApiProblem && e.code == "FORBIDDEN") PurchasesState.Hidden else PurchasesState.Failed(errorRef(e))
        }
    }

    /** Reads again whenever this member changes. Runs until cancelled. */
    suspend fun watch() {
        MemberChanges.events.filter { it == memberId }.collect { reload() }
    }
}
