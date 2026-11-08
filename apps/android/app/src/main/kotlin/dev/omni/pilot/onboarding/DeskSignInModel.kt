package dev.omni.pilot.onboarding

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.deskSignInOpen
import dev.omni.pilot.api.deskSignInStatus
import dev.omni.pilot.api.deskSignInWithdraw
import dev.omni.pilot.api.model.Client
import dev.omni.pilot.api.model.DeskSignInBody
import dev.omni.pilot.api.model.DeskSignInStatusState
import dev.omni.pilot.api.model.PickupBody
import dev.omni.pilot.api.model.SessionTokens
import dev.omni.pilot.strings.K
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext

/**
 * [ticket] is the open request, if any. [lastPhone] is the number of the latest request, to pre-fill the phone screen
 * once the request is closed. [reason], [error] and [notice] are [errorRef]s: [reason] says why the desk was opened for
 * the person (`DESK_SIGN_IN_REQUIRED`), [error] is a failed open, and [notice] is how the last request ended.
 */
data class DeskSignInState(
    val ticket: DeskTicket? = null,
    val lastPhone: String? = null,
    val busy: Boolean = false,
    val reason: String? = null,
    val error: String? = null,
    val notice: String? = null,
)

/**
 * Sign-in by desk approval (D378). [open] asks for a request and seals its pickup token before anything else; [poll]
 * asks the server what became of it. An `approved` answer carries the session exactly once, so the ticket is cleared
 * whether or not [SignInFinisher] succeeds, and the session goes through the finisher. [open] and [poll] run in [scope]
 * (the app's) and the caller waits for them: the screen stopping (turned off, Home, a rotation) cancels the caller, not
 * the call that carries the pickup token or the one-time session, so its answer still lands here (review I3). The
 * ticket's sealed writes ([DeskTicketStore.save] and [DeskTicketStore.clear] wait for the disk) run on [io], and run to
 * the end when the caller is cancelled, so a ticket is never left behind or lost by a screen that went away.
 */
class DeskSignInModel(
    private val api: ApiClient,
    private val store: DeskTicketStore,
    private val installationId: suspend () -> String,
    private val pilotBranchId: String,
    private val finisher: SignInFinisher,
    private val scope: CoroutineScope,
    private val io: CoroutineDispatcher,
) {
    private val _state = MutableStateFlow(store.load().let { DeskSignInState(ticket = it, lastPhone = it?.phone) })
    val state: StateFlow<DeskSignInState> = _state.asStateFlow()

    private val opening = AtomicBoolean(false)
    private val polling = AtomicBoolean(false)

    /** Asks for a desk request for [phone] (E.164). True when a ticket is held afterwards; false leaves [DeskSignInState.error]. */
    suspend fun open(phone: String, reason: String? = null): Boolean = scope.async { openNow(phone, reason) }.await()

    private suspend fun openNow(phone: String, reason: String?): Boolean {
        if (!opening.compareAndSet(false, true)) return _state.value.ticket != null
        _state.update { it.copy(busy = true, error = null, notice = null, lastPhone = phone) }
        try {
            val opened = api.deskSignInOpen(
                DeskSignInBody(branch_id = pilotBranchId, phone_e164 = phone, install_id = installationId(), client = Client.android),
            )
            val ticket = DeskTicket(opened.pickup_token, opened.reference, phone, opened.expires_at)
            held(ticket, reason)
            return true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = errorRef(e)) }
            return false
        } finally {
            _state.update { it.copy(busy = false) }
            opening.set(false)
        }
    }

    /**
     * One status call. Nothing changes while the request is open or the call fails (a rate limit, the network, a server
     * error): the next poll asks again.
     */
    suspend fun poll() = scope.async { pollNow() }.await()

    private suspend fun pollNow() {
        val ticket = _state.value.ticket ?: return
        if (!polling.compareAndSet(false, true)) return
        try {
            val answer = try {
                api.deskSignInStatus(PickupBody(ticket.pickupToken))
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                return
            }
            val session = answer.session
            when {
                answer.state == DeskSignInStatusState.APPROVED && session != null -> finish(ticket, session)
                // The person gave the request up while this call was out: its answer is moot.
                _state.value.ticket?.pickupToken != ticket.pickupToken -> Unit
                answer.state == DeskSignInStatusState.OPEN -> Unit
                answer.state == DeskSignInStatusState.APPROVED || answer.state == DeskSignInStatusState.CLAIMED ->
                    closed(ticket, notice = "DESK_REQUEST_CLOSED")
                answer.state == DeskSignInStatusState.DECLINED -> closed(ticket, notice = K.DESK_PENDING_DECLINED)
                answer.state == DeskSignInStatusState.EXPIRED -> closed(ticket, notice = K.DESK_SIGN_IN_EXPIRED)
                answer.state == DeskSignInStatusState.WITHDRAWN -> closed(ticket)
            }
        } finally {
            polling.set(false)
        }
    }

    private suspend fun finish(ticket: DeskTicket, session: SessionTokens) {
        var failure: Throwable? = null
        try {
            finisher.finish(session)
        } catch (e: CancellationException) {
            // The finisher goes on in the app scope; the server will not hand the session out again.
            closed(ticket)
            throw e
        } catch (e: Exception) {
            failure = e
        }
        closed(ticket, error = failure?.let(::errorRef))
    }

    /**
     * Saves [ticket] and shows it. The write and the state update finish together when the caller is cancelled: a cancelled
     * caller coming back from [io] would throw before a state update placed after the write (review I1).
     */
    private suspend fun held(ticket: DeskTicket, reason: String?) = withContext(NonCancellable) {
        withContext(io) { store.save(ticket) }
        _state.update { it.copy(ticket = ticket, reason = reason) }
    }

    /** Clears the ticket and shows how the request ended; like [held], both finish when the caller is cancelled. */
    private suspend fun closed(ticket: DeskTicket, notice: String? = null, error: String? = null) = withContext(NonCancellable) {
        withContext(io) { store.clear() }
        _state.update { it.copy(ticket = null, lastPhone = ticket.phone, notice = notice, error = error, reason = null, busy = false) }
    }

    /** Gives up the request (the withdraw call is best effort) so the person can ask for a WhatsApp code again. */
    suspend fun useCode() {
        val ticket = _state.value.ticket ?: return
        _state.update { it.copy(busy = true) }
        try {
            api.deskSignInWithdraw(PickupBody(ticket.pickupToken))
        } catch (e: CancellationException) {
            closed(ticket)
            throw e
        } catch (_: Exception) {
            // The request expires on its own.
        }
        closed(ticket)
    }

    /** Drops a finish error once it has been shown (the phone screen's banner shows it). */
    fun consumeError() {
        _state.update { it.copy(error = null) }
    }

    fun consumeNotice() {
        _state.update { it.copy(notice = null) }
    }
}
