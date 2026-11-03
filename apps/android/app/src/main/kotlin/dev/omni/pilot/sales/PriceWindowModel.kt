package dev.omni.pilot.sales

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.createPrice
import dev.omni.pilot.api.model.CreatePriceBody
import dev.omni.pilot.api.model.PriceEntry
import dev.omni.pilot.api.model.PriceKindInput
import dev.omni.pilot.api.model.RetirePriceBody
import dev.omni.pilot.api.model.UpdatePriceBody
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.retirePrice
import dev.omni.pilot.api.updatePrice
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.ConfirmedWrite
import dev.omni.pilot.ui.Feedback
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.json.JsonPrimitive

enum class PriceMode { Add, Change, Retire }

/**
 * What a price window holds. [kind], [size] and [level] are the add form's pick; [entry] is the row as last read (change and
 * remove; once it is gone it stays as last seen, for the text, and [closed] is set). [price] is typed shekels (blank to start with). [taken] says the picked triple is already
 * live. [confirming] is the second step, which shows what will change. [error] is an errorRef. [closed] says the entry is gone,
 * so Confirm stays off. [done] is the catalog key of the feedback text once the write went through.
 */
data class PriceWindowState(
    val kind: String = "personal",
    val size: Int = 1,
    val level: Int = 1,
    val price: String = "",
    val reason: String = "",
    val priceError: Boolean = false,
    val reasonError: Boolean = false,
    val taken: Boolean = false,
    val confirming: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val closed: Boolean = false,
    val done: String? = null,
    val entry: PriceEntry? = null,
)

val PRICE_SIZES = listOf(1, 6, 12, 24, 48)
val PRICE_LEVELS = (1..9).toList()
private val PRICE_KINDS = listOf("personal", "couples")
private const val REASON_MAX = 500
private const val PRICE_TAKEN = "PRICE_TAKEN"
private const val PRICE_RETIRED = "PRICE_RETIRED"
private const val NOT_FOUND = "NOT_FOUND"

/** What one send holds: the add, or the change or removal of the entry with [id]. */
private sealed interface PriceWrite {
    class Add(val body: CreatePriceBody) : PriceWrite
    class Change(val id: String, val body: UpdatePriceBody) : PriceWrite
    class Retire(val id: String, val body: RetirePriceBody) : PriceWrite
}

/**
 * The window that adds, changes or removes a price list entry (port of the desktop `PriceWindow`, D331, D278): a form, then a
 * confirmation step ([next]) that shows what will change, then the send ([confirm]). The reason is required and sent trimmed.
 * Change and remove send the version of [entry] as last read.
 *
 * It is one intent ([ConfirmedWrite]): after a dropped connection another press resends the same body under the same key;
 * an edit, or any answer from the server, makes a new one. [onStale] reads the list again and returns it (it throws when the
 * read failed). `PRICE_TAKEN` (add) goes back to the form with the error. `PRICE_RETIRED` and `NOT_FOUND` (change, remove)
 * close the window: Confirm stays off. `VERSION_CONFLICT` takes the winner's row from the new list, so the confirmation shows
 * the refreshed old price and the next press sends the new version under a new key; if the row is gone it is closed as
 * `PRICE_RETIRED`.
 */
class PriceWindowModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    val mode: PriceMode,
    entry: () -> PriceEntry?,
    private val prices: () -> List<PriceEntry>,
    private val onStale: suspend () -> List<PriceEntry>,
    newKey: () -> String = ::newIdempotencyKey,
) {
    private val id: String?
    private val _state: MutableStateFlow<PriceWindowState>

    init {
        val first = if (mode == PriceMode.Add) null else entry()
        id = first?.price_id
        val gone = mode != PriceMode.Add && first == null
        _state = MutableStateFlow(PriceWindowState(entry = first, closed = gone, error = if (gone) PRICE_RETIRED else null))
    }

    val state: StateFlow<PriceWindowState> = _state.asStateFlow()

    private val needsPrice get() = mode != PriceMode.Retire

    private val write = ConfirmedWrite(
        scope,
        prepare = ::prepare,
        send = { w, key ->
            val m = Mutation(key)
            when (w) {
                is PriceWrite.Add -> api.createPrice(acting.branchId, acting.role, w.body, m)
                is PriceWrite.Change -> api.updatePrice(acting.branchId, acting.role, w.id, w.body, m)
                is PriceWrite.Retire -> api.retirePrice(acting.branchId, acting.role, w.id, w.body, m)
            }
        },
        onSuccess = {
            val text = when (mode) {
                PriceMode.Add -> K.FEEDBACK_PRICE_ADDED
                PriceMode.Change -> K.FEEDBACK_PRICE_CHANGED
                PriceMode.Retire -> K.FEEDBACK_PRICE_RETIRED
            }
            Feedback.show(text)
            // The list shows the write: read it again (a failure here only leaves the list as it was).
            stale()
            _state.update { it.copy(done = text) }
        },
        onError = ::failed,
        reload = ::reloaded,
        onBusy = { busy -> _state.update { if (busy) it.copy(busy = true, error = null) else it.copy(busy = false) } },
        newKey = newKey,
        allowHeld = { _state.value.confirming },
    )

    private fun edit(change: (PriceWindowState) -> PriceWindowState) {
        _state.update { s -> change(s).let { it.copy(taken = mode == PriceMode.Add && isLive(prices(), it.kind, it.size, it.level)) } }
        write.inputsChanged()
    }

    fun setKind(kind: String) {
        if (mode == PriceMode.Add && kind in PRICE_KINDS) edit { it.copy(kind = kind) }
    }

    fun setSize(size: Int) {
        if (mode == PriceMode.Add && size in PRICE_SIZES) edit { it.copy(size = size) }
    }

    fun setLevel(level: Int) {
        if (mode == PriceMode.Add && level in PRICE_LEVELS) edit { it.copy(level = level) }
    }

    fun setPrice(text: String) = edit { it.copy(price = text, priceError = false) }

    fun setReason(text: String) = edit {
        val next = text.take(REASON_MAX)
        it.copy(reason = next, reasonError = if (next.isNotBlank()) false else it.reasonError)
    }

    /** The form's press: checks the input and, when it is complete and the entry is free, opens the confirmation. Sends nothing. */
    fun next() {
        val s = _state.value
        val priceBad = needsPrice && parseNis(s.price) == null
        val reasonBad = s.reason.isBlank()
        _state.update { it.copy(priceError = priceBad, reasonError = reasonBad) }
        if (priceBad || reasonBad || s.taken) return
        _state.update { it.copy(confirming = true, error = shownError(it)) }
    }

    /** Leaves the confirmation for the form; the input stays. */
    fun back() = _state.update { it.copy(confirming = false, error = shownError(it)) }

    /** The confirmation's press: sends the write (on the app scope, so it is announced even if the window has gone). */
    fun confirm() {
        if (_state.value.confirming) write.submit()
    }

    /** A closed window keeps saying why; anything else starts clean. */
    private fun shownError(s: PriceWindowState): String? = if (s.closed) PRICE_RETIRED else null

    /** The write to send, or null when the entry is gone or the input is not complete. */
    private fun prepare(): PriceWrite? {
        val s = _state.value
        if (s.closed || !s.confirming) return null
        val reason = s.reason.trim()
        val minor = if (needsPrice) parseNis(s.price) else 0
        if (reason.isEmpty() || minor == null) return null
        return when (mode) {
            PriceMode.Add -> {
                if (s.taken) return null
                PriceWrite.Add(CreatePriceBody(PriceKindInput.valueOf(s.kind), JsonPrimitive(s.size), s.level, minor, reason))
            }
            PriceMode.Change -> {
                val cur = s.entry ?: return null
                PriceWrite.Change(cur.price_id, UpdatePriceBody(minor, reason, cur.version))
            }
            PriceMode.Retire -> {
                val cur = s.entry ?: return null
                PriceWrite.Retire(cur.price_id, RetirePriceBody(reason, cur.version))
            }
        }
    }

    /** Reads the list again; null when that failed (the window then works with what it has). */
    private suspend fun stale(): List<PriceEntry>? = try {
        onStale()
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }

    private suspend fun failed(e: Exception) {
        _state.update { it.copy(error = errorRef(e)) }
        val code = (e as? ApiProblem)?.code
        if (mode == PriceMode.Add && code == PRICE_TAKEN) {
            val list = stale() ?: prices()
            _state.update { it.copy(confirming = false, taken = isLive(list, it.kind, it.size, it.level)) }
        } else if (mode != PriceMode.Add && (code == PRICE_RETIRED || code == NOT_FOUND)) {
            _state.update { it.copy(closed = true) }
            stale()
        }
    }

    /** After a `VERSION_CONFLICT`: takes the winner's row, or closes the window when the row is gone. True: fresh data arrived. */
    private suspend fun reloaded(): Boolean {
        val found = onStale().find { it.price_id == id }
        _state.update { if (found == null) it.copy(closed = true, error = PRICE_RETIRED) else it.copy(entry = found) }
        return true
    }
}
