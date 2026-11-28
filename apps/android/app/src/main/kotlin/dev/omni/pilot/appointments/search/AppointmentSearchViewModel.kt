package dev.omni.pilot.appointments.search

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.model.AppointmentSearchHit
import dev.omni.pilot.api.model.AppointmentSearchHitKind
import dev.omni.pilot.api.searchAppointments
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** The terms shorter than this many code points (after trimming) are not sent. */
const val SEARCH_MIN_CODE_POINTS = 2

/**
 * What the search page shows. [query] is the text typed; [hits] are the known hits in the server's order (upcoming part,
 * then past part); [nextCursor] is set while more pages remain; [searched] is true once a term has been answered, so an empty
 * [hits] means "nothing found"; [error] is an errorRef, and what was shown stays.
 */
data class AppointmentSearchState(
    val query: String = "",
    val hits: List<AppointmentSearchHit> = emptyList(),
    val nextCursor: String? = null,
    val loading: Boolean = false,
    val loadingMore: Boolean = false,
    val searched: Boolean = false,
    val error: String? = null,
)

/** Only the kinds this app knows, with the body that goes with them: a hit of a newer kind, or without its body, is skipped. */
private fun AppointmentSearchHit.known(): Boolean =
    (kind == AppointmentSearchHitKind.APPOINTMENT && appointment != null) || (kind == AppointmentSearchHitKind.TOUR && tour != null)

private fun AppointmentSearchHit.key(): String = if (appointment != null) "a-${appointment!!.id}" else "t-${tour?.id}"

/**
 * The appointment search (S31, D538, D539) of one acting role: the typed term waits [debounceMs] after the last key and goes
 * to the server only with at least two code points; the newest term wins, so an older term's late answer is dropped.
 */
class AppointmentSearchViewModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val debounceMs: Long = 300,
) {
    private val role: ActingRole get() = acting.role
    private val _state = MutableStateFlow(AppointmentSearchState())
    val state: StateFlow<AppointmentSearchState> = _state.asStateFlow()
    private val gen = AtomicInteger()

    /** Types [text]; the results follow [debounceMs] after the last key. A newer call supersedes this one. */
    suspend fun setQuery(text: String) {
        val mine = gen.incrementAndGet()
        val term = text.trim()
        if (!sendable(term)) {
            _state.value = AppointmentSearchState(query = text)
            return
        }
        _state.update { it.copy(query = text, nextCursor = null, loadingMore = false) }
        if (debounceMs > 0) delay(debounceMs)
        if (mine != gen.get()) return
        fetch(mine, term)
    }

    /** Reads the first page of [term] as generation [mine]; an answer, or a failure, of an older generation is dropped. */
    private suspend fun fetch(mine: Int, term: String) {
        _state.update { it.copy(loading = true) }
        try {
            val page = api.searchAppointments(acting.branchId, role, term)
            if (mine == gen.get()) {
                _state.update {
                    it.copy(
                        hits = page.data.filter { h -> h.known() },
                        nextCursor = page.page?.takeIf { p -> p.has_more }?.next_cursor,
                        loading = false, searched = true, error = null,
                    )
                }
            }
        } catch (e: CancellationException) {
            // A request cancelled with the page's scope must not leave the page loading.
            if (mine == gen.get()) _state.update { it.copy(loading = false) }
            throw e
        } catch (e: Exception) {
            if (mine == gen.get()) _state.update { it.copy(loading = false, error = errorRef(e)) }
        }
    }

    /**
     * What the page does when it comes into composition with [text] in its field (a return from a result, or a page recreated
     * by a rotation or a restart): a term this model has not answered is searched at once, with no pause; the answered one is
     * only read again ([refresh]). A text too short to send leaves the model as it is.
     */
    suspend fun resume(text: String) {
        val term = text.trim()
        val s = _state.value
        if (!sendable(term)) return refresh()
        if (s.searched && s.query.trim() == term) return refresh()
        val mine = gen.incrementAndGet()
        _state.update { it.copy(query = text, nextCursor = null, loadingMore = false) }
        fetch(mine, term)
    }

    /** Appends the next page for the same term; dropped when a newer term started meanwhile. */
    suspend fun loadMore() {
        val s = _state.value
        val cursor = s.nextCursor ?: return
        if (s.loadingMore) return
        val mine = gen.get()
        val term = s.query.trim()
        _state.update { it.copy(loadingMore = true) }
        try {
            val page = api.searchAppointments(acting.branchId, role, term, cursor)
            if (mine == gen.get()) {
                _state.update {
                    val seen = it.hits.map { h -> h.key() }.toSet()
                    it.copy(
                        hits = it.hits + page.data.filter { h -> h.known() && h.key() !in seen },
                        nextCursor = page.page?.takeIf { p -> p.has_more }?.next_cursor,
                        loadingMore = false, error = null,
                    )
                }
            }
        } catch (e: CancellationException) {
            if (mine == gen.get()) _state.update { it.copy(loadingMore = false) }
            throw e
        } catch (e: Exception) {
            if (mine == gen.get()) _state.update { it.copy(loadingMore = false, error = errorRef(e)) }
        }
    }

    /**
     * Reads the first page again for the term already answered, at once (no pause): the page calls it when it comes back, so an
     * appointment cancelled or moved meanwhile leaves the results. Nothing is sent before a term has been answered. A newer
     * term typed meanwhile wins, as for [setQuery].
     */
    suspend fun refresh() {
        val s = _state.value
        val term = s.query.trim()
        if (!s.searched || !sendable(term)) return
        val mine = gen.incrementAndGet()
        try {
            val page = api.searchAppointments(acting.branchId, role, term)
            if (mine == gen.get()) {
                _state.update {
                    it.copy(
                        hits = page.data.filter { h -> h.known() },
                        nextCursor = page.page?.takeIf { p -> p.has_more }?.next_cursor,
                        loading = false, loadingMore = false, error = null,
                    )
                }
            }
        } catch (e: CancellationException) {
            // a read it took over (a first page or Load more) dropped its own answer, so this one ends that read's busy state
            if (mine == gen.get()) _state.update { it.copy(loading = false, loadingMore = false) }
            throw e
        } catch (e: Exception) {
            if (mine == gen.get()) _state.update { it.copy(loading = false, loadingMore = false, error = errorRef(e)) }
        }
    }

    /** Empties the field and the results and drops every answer still on its way. */
    fun clear() {
        gen.incrementAndGet()
        _state.value = AppointmentSearchState()
    }

    private fun sendable(term: String) = term.codePointCount(0, term.length) >= SEARCH_MIN_CODE_POINTS
}
