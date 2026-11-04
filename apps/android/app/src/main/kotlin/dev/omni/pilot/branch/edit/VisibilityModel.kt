package dev.omni.pilot.branch.edit

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.card
import dev.omni.pilot.api.cardVisibility
import dev.omni.pilot.api.model.StaffCard
import dev.omni.pilot.api.model.Target
import dev.omni.pilot.api.model.VisibilityBody
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * One thing a manager can hide. [target] is the wire name (`card`, `photo`, `background`, `certificate`); [certificateId] is
 * set for a certificate. [label] is the certificate's title, or the string key of the other three (the screen resolves it).
 * [hidden] is what the card says now; [wanted] is what the manager has chosen.
 */
data class VisibilityRow(val target: String, val certificateId: String?, val label: String, val hidden: Boolean, val wanted: Boolean) {
    /** Stable across re-reads: the row's identity for the chosen state and for a test tag. */
    val key: String get() = if (certificateId == null) target else "cert-$certificateId"
}

data class VisibilityState(
    val card: StaffCard? = null,
    val rows: List<VisibilityRow> = emptyList(),
    val reason: String = "",
    val busy: Boolean = false,
    /** An errorRef (an API error code or a catalog key); a failed first read and a failed apply both land here. */
    val error: String? = null,
    val reasonMissing: Boolean = false,
    /** Apply was pressed with nothing changed. Cleared by the next switch. */
    val unchanged: Boolean = false,
    /** Every changed row was applied; the screen leaves. */
    val done: Boolean = false,
)

/**
 * The manager's hide and show page for one card (port of `VisibilityDialog.tsx`, plan 37b rulings 10-12). It reads the card
 * itself, so it works when the route is rebuilt after the process died. [apply] sends one call per changed row, in the order
 * card, photo, background, then certificates by position. The card, photo and background rows compare the card's `version`,
 * a certificate its own; each call takes its version from the card the previous call answered. Each answer goes to
 * [onSaved]. A failure re-reads the card and stops: rows already applied stay applied and the next Apply sends only the rows
 * that still differ. The reason is this page's own (ruling 10).
 */
class VisibilityModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val staffId: String,
    private val onSaved: (StaffCard) -> Unit,
    private val scope: CoroutineScope,
    private val calls: IdempotentCall = IdempotentCall(),
) {
    private val _state = MutableStateFlow(VisibilityState())
    val state: StateFlow<VisibilityState> = _state.asStateFlow()

    /** What the manager chose, by [VisibilityRow.key]; a row that is not in it keeps what the card says. */
    private val chosen = MutableStateFlow<Map<String, Boolean>>(emptyMap())
    private val running = AtomicBoolean(false)

    /** Reads the card. A second call keeps every switch the manager flipped and the reason, and takes the new card. */
    suspend fun load() {
        try {
            val card = api.card(acting.branchId, staffId, acting.role)
            _state.update { show(it, card).copy(error = null) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (_state.value.card == null) _state.update { it.copy(error = errorRef(e)) }
        }
    }

    /** Flips row [index] to the opposite of what it is now wanted as. */
    fun toggle(index: Int) {
        if (_state.value.busy) return
        val row = _state.value.rows.getOrNull(index) ?: return
        chosen.update { it + (row.key to !row.wanted) }
        _state.update { s -> s.copy(rows = s.rows.map { if (it.key == row.key) it.copy(wanted = !it.wanted) else it }, unchanged = false) }
    }

    fun reason(text: String) {
        if (_state.value.busy) return
        _state.update { it.copy(reason = text.take(REASON_MAX), reasonMissing = if (text.isBlank()) it.reasonMissing else false) }
    }

    /** Sends the changed rows. With none changed it says so; without a reason it sends nothing. A press while a send is out does nothing. */
    fun apply() {
        val s = _state.value
        val start = s.card ?: return
        if (s.busy || s.done) return
        val changed = s.rows.filter { it.wanted != it.hidden }
        if (changed.isEmpty()) {
            _state.update { it.copy(unchanged = true) }
            return
        }
        val reason = s.reason.trim()
        if (reason.isEmpty()) {
            _state.update { it.copy(reasonMissing = true) }
            return
        }
        // Claimed on the pressing thread: a second press before the coroutine starts finds it taken.
        if (!running.compareAndSet(false, true)) return
        _state.update { it.copy(busy = true, error = null, reasonMissing = false, unchanged = false) }
        scope.launch {
            try {
                send(start, changed, reason)
            } finally {
                _state.update { it.copy(busy = false) }
                running.set(false)
            }
        }
    }

    private suspend fun send(start: StaffCard, changed: List<VisibilityRow>, reason: String) {
        var current = start
        for (row in changed) {
            val body = VisibilityBody(
                target = Target.valueOf(row.target),
                certificate_id = row.certificateId,
                hidden = row.wanted,
                reason = reason,
                expected_version = versionOf(current, row),
            )
            try {
                // The same body after a lost answer goes under the same key; a decided answer starts a new one.
                val signature = "${body.target}|${body.certificate_id}|${body.hidden}|${body.reason}|${body.expected_version}"
                current = calls.run(signature) { key ->
                    api.cardVisibility(acting.branchId, staffId, acting.role, body, Mutation(key))
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // What was applied before this row stays; show the card as it is now and send nothing more.
                _state.update { it.copy(error = errorRef(e)) }
                reread()
                return
            }
            _state.update { show(it, current) }
            onSaved(current)
        }
        _state.update { it.copy(done = true) }
    }

    private suspend fun reread() {
        try {
            val card = api.card(acting.branchId, staffId, acting.role)
            _state.update { show(it, card) }
            onSaved(card)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // The card on screen stays; the error line already says why the apply stopped.
        }
    }

    /** The version the server checks for [row]: a certificate has its own; the card, photo and background share the card's. */
    private fun versionOf(card: StaffCard, row: VisibilityRow): Int =
        if (row.certificateId == null) card.version else card.certificates.find { it.id == row.certificateId }?.version ?: card.version

    /** [s] over [card]: the rows are rebuilt from the card, and every choice the manager made is kept for the rows that still exist. */
    private fun show(s: VisibilityState, card: StaffCard): VisibilityState {
        val picks = chosen.value
        val rows = rowsOf(card).map { r -> r.copy(wanted = picks[r.key] ?: r.hidden) }
        return s.copy(card = card, rows = rows)
    }

    private fun rowsOf(card: StaffCard): List<VisibilityRow> = buildList {
        add(VisibilityRow("card", null, K.VISIBILITY_CARD, card.hidden == true, card.hidden == true))
        if (card.photo != null) add(VisibilityRow("photo", null, K.VISIBILITY_PHOTO, card.photo_hidden == true, card.photo_hidden == true))
        if (card.background != null) add(VisibilityRow("background", null, K.VISIBILITY_BACKGROUND, card.background_hidden == true, card.background_hidden == true))
        for (c in card.certificates.sortedBy { it.position }) add(VisibilityRow("certificate", c.id, c.title, c.hidden == true, c.hidden == true))
    }
}
