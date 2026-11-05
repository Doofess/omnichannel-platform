package dev.omni.pilot.branch.edit

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.answerMayBeLost
import dev.omni.pilot.api.model.BranchInfo
import dev.omni.pilot.api.model.BranchLocationBody
import dev.omni.pilot.api.model.BranchLocationBodyLocation
import dev.omni.pilot.api.publicBranch
import dev.omni.pilot.api.saveBranchLocation
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.ConfirmedWrite
import dev.omni.pilot.ui.Feedback
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** A map pin: both coordinates read and in range, rounded to six places (about 0.1 m). */
data class Pin(val lat: Double, val lng: Double)

/**
 * What the location form holds. [lat] and [lng] are the text typed (they stay text so a half-typed number is not lost);
 * [placeRef] is the Google place a pasted link named, dropped by every other way of setting the pin (D266).
 */
data class LocationEditState(
    /** The branch as last read; null until [LocationEditModel.load] has an answer. */
    val info: BranchInfo? = null,
    val lat: String = "",
    val lng: String = "",
    val paste: String = "",
    /** A catalog key: why the pasted text gave no pin. */
    val pasteError: String? = null,
    val placeRef: String? = null,
    /** A Save or a Remove is out. */
    val busy: Boolean = false,
    /** An errorRef (an API error code or a catalog key) of the load or the write. */
    val error: String? = null,
    /** A remove was sent and its answer is not known (a dropped connection, a 5xx): it goes again with the same key. */
    val removePending: Boolean = false,
    val done: Boolean = false,
)

internal fun round6(x: Double) = Math.round(x * 1e6) / 1e6

/** A typed coordinate. `[0-9]`, not `\d`, which on Android (ICU) admits every Unicode digit and `toDouble()` would then throw. */
internal val NUMBER_TEXT = Regex("""[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)""")

/** A coordinate field's number, or null when it is empty, not a number or out of range. */
private fun readCoordinate(text: String, limit: Double): Double? {
    val t = text.trim()
    if (t.isEmpty() || !NUMBER_TEXT.matches(t)) return null
    val n = t.toDouble()
    return if (n.isFinite() && Math.abs(n) <= limit) n else null
}

/** The pin the two fields name, or null while either is empty, unreadable or out of range. */
fun LocationEditState.pin(): Pin? {
    val la = readCoordinate(lat, 90.0) ?: return null
    val ln = readCoordinate(lng, 180.0) ?: return null
    return Pin(round6(la), round6(ln))
}

private fun coordinateText(x: Double) = jsNumber(round6(x))

/** Whether the draft differs from the pin the page was read with (so a reload must keep the version it started from). */
fun LocationEditState.changed(): Boolean {
    val i = info ?: return false
    if (removePending) return true
    val stored = i.location
    return lat != (stored?.let { coordinateText(it.lat) } ?: "") ||
        lng != (stored?.let { coordinateText(it.lng) } ?: "") ||
        placeRef != stored?.google_place_id
}

/** Everything one write sends, fixed when it is pressed so a resend after a lost answer sends the same body. [pin] null removes the pin. */
private class LocationSnapshot(val expectedVersion: Int, val pin: Pin?, val placeRef: String?)

/**
 * The map-pin editor (port of `LocationDialog.tsx`, plan 37b ruling 16): a pasted Google Maps link, the two coordinate fields
 * and a move on the map all set the same pin; every way but a link drops the Google place (D266). Save sends the pin with the
 * page's version; [removePin] (after the screen's confirmation) sends `location: null`. Both go through [ConfirmedWrite], so a
 * retry after a lost answer reuses the idempotency key. A conflict re-reads the branch, keeps the pin the user set and takes the
 * new version (ruling 12); a reload (rotation, recreation) under a change keeps the version the draft started from. [onSaved]
 * gets the branch the server answered.
 */
class LocationEditModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val onSaved: (BranchInfo) -> Unit,
    scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(LocationEditState())
    val state: StateFlow<LocationEditState> = _state.asStateFlow()

    private val answer = AtomicReference<BranchInfo?>(null)

    private fun busy(busy: Boolean, removing: Boolean) {
        _state.update {
            if (busy) it.copy(busy = true, error = null, removePending = it.removePending || removing) else it.copy(busy = false)
        }
    }

    private val saveWrite = ConfirmedWrite(
        scope,
        prepare = { snapshotOf(removing = false) },
        send = ::send,
        onSuccess = { saved() },
        onError = ::failed,
        reload = ::reread,
        onBusy = { busy(it, removing = false) },
    )

    private val removeWrite = ConfirmedWrite(
        scope,
        prepare = { snapshotOf(removing = true) },
        send = ::send,
        onSuccess = { saved() },
        onError = ::failed,
        reload = ::reread,
        onBusy = { busy(it, removing = true) },
    )

    private fun edit(change: (LocationEditState) -> LocationEditState) {
        _state.update(change)
        saveWrite.inputsChanged()
    }

    /** Reads the branch and starts the draft from its pin. A second call is a reload: see [rebase]. */
    suspend fun load() {
        try {
            val info = api.publicBranch(acting.branchId)
            _state.update { s -> if (s.info == null) fresh(s, info) else rebase(s, info, reload = true) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (_state.value.info == null) _state.update { it.copy(error = errorRef(e)) }
        }
    }

    private fun fresh(s: LocationEditState, info: BranchInfo) = s.copy(
        info = info,
        error = null,
        lat = info.location?.let { coordinateText(it.lat) }.orEmpty(),
        lng = info.location?.let { coordinateText(it.lng) }.orEmpty(),
        placeRef = info.location?.google_place_id,
        paste = "",
        pasteError = null,
    )

    /**
     * The newer [newer] replaces the old branch. A draft with no change takes the newer pin. A draft with a change (a pin
     * set, typed, pasted or moved, or a remove pending), judged against the branch the draft was based on, stays as it is;
     * a reload keeps the version it started from so the next Save meets `VERSION_CONFLICT` instead of overwriting another
     * manager's pin, and only the read after a conflict takes the new version (ruling 12).
     */
    private fun rebase(s: LocationEditState, newer: BranchInfo, reload: Boolean): LocationEditState {
        val old = s.info ?: return fresh(s, newer)
        if (!s.changed()) return fresh(s, newer).copy(error = s.error)
        return s.copy(info = if (reload) newer.copy(version = old.version) else newer)
    }

    /** Pasted text: a readable link or "lat, lng" sets the pin (and the place a link names); anything else shows why not. */
    fun paste(text: String) = edit { s ->
        val base = s.copy(paste = text, placeRef = null)
        if (text.isBlank()) {
            base.copy(pasteError = null)
        } else {
            when (val parsed = parseMapsLink(text)) {
                is MapsParse.Ok -> base.copy(
                    pasteError = null,
                    lat = coordinateText(parsed.lat),
                    lng = coordinateText(parsed.lng),
                    placeRef = parsed.placeRef,
                )
                is MapsParse.Failed -> base.copy(pasteError = if (parsed.reason == "short") K.BRANCH_LOCATION_SHORT_LINK else K.BRANCH_LOCATION_UNRECOGNISED)
            }
        }
    }

    /** The two coordinate fields were edited: the pin is no longer the pasted place. */
    fun typed(lat: String, lng: String) = edit { it.copy(lat = lat, lng = lng, placeRef = null, pasteError = null) }

    /** The pin was dragged or the map tapped: the pin is no longer the pasted place, and the pasted text is stale. */
    fun moved(lat: Double, lng: Double) =
        edit { it.copy(lat = coordinateText(lat), lng = coordinateText(lng), placeRef = null, paste = "", pasteError = null) }

    // Writing -------------------------------------------------------------------------------------------------------

    /** Saves the pin. Nothing is sent without one. */
    fun save() {
        if (_state.value.busy) return
        saveWrite.submit()
    }

    /** Removes the pin; the screen asks first. */
    fun removePin() {
        if (_state.value.busy) return
        removeWrite.submit()
    }

    private fun snapshotOf(removing: Boolean): LocationSnapshot? {
        val s = _state.value
        val info = s.info ?: return null
        if (removing) return LocationSnapshot(info.version, null, null)
        val pin = s.pin() ?: return null
        return LocationSnapshot(info.version, pin, s.placeRef)
    }

    private suspend fun send(snapshot: LocationSnapshot, key: String) {
        val location = snapshot.pin?.let { BranchLocationBodyLocation(it.lat, it.lng, snapshot.placeRef) }
        val body = BranchLocationBody(location = location, expected_version = snapshot.expectedVersion)
        answer.set(api.saveBranchLocation(acting.branchId, acting.role, body, Mutation(key)))
    }

    private fun saved() {
        val info = answer.getAndSet(null) ?: return
        _state.update { fresh(it, info).copy(removePending = false, done = true) }
        onSaved(info)
        Feedback.show(K.BRANCH_EDIT_SAVED)
    }

    private fun failed(e: Exception) {
        // An answer that may be lost (as ConfirmedWrite judges it) leaves the remove unanswered: it goes again with its key.
        // Any other outcome ends the intent.
        _state.update { it.copy(error = errorRef(e), removePending = it.removePending && answerMayBeLost(e)) }
    }

    /** After a conflict: the newer branch replaces the old one; the user's pin stays. True when the read worked. */
    private suspend fun reread(): Boolean = try {
        val info = api.publicBranch(acting.branchId)
        _state.update { s -> rebase(s, info, reload = false) }
        true
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        false
    }
}
