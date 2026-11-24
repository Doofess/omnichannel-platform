package dev.omni.pilot.gate

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.me
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.auth.AuthRepository
import dev.omni.pilot.auth.SessionStatus
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * What the app shows: [route], the account it was derived from, and [loading] while the stored session is still being
 * read or the first account read is in flight (nothing to route on yet, so no screen should be chosen). [branchId] is
 * the branch the person works in while [route] is Home, null otherwise.
 */
data class GateState(val route: GateRoute, val me: Me?, val loading: Boolean, val branchId: String? = null)

/** The branch each account last worked in on this phone; it survives a sign-out. */
interface BranchMemory {
    suspend fun lastBranch(accountId: String): String?
    suspend fun setLastBranch(accountId: String, branchId: String)
}

/** Follows the sign-in state, reads `/me`, and turns both into a [GateRoute]. Owned by the app graph; it lives as long as [scope]. */
class GateViewModel(
    private val auth: AuthRepository,
    private val api: ApiClient,
    private val pilotBranchId: String,
    scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(GateState(GateRoute.PhoneSignIn, null, loading = true))
    val state: StateFlow<GateState> = _state.asStateFlow()

    // One read at a time, so an older answer cannot land after a newer one.
    private val readLock = Mutex()

    // Reads are numbered as they start ([started]); [answeredFrom] is the number of the latest read that came back with
    // the account. A request that waited while a read numbered above its own ticket started and answered is already
    // answered, so a sign-in reads `/me` once. Both change only under [readLock]; a failed or cancelled read answers nothing.
    @Volatile private var started = 0L
    @Volatile private var answeredFrom = 0L

    init {
        scope.launch {
            auth.session.collectLatest { status ->
                when (status) {
                    // supabase-kt sets Initializing on every stop of the app, and the screen must survive a trip to another app.
                    SessionStatus.Initializing -> if (_state.value.me == null) _state.value = _state.value.copy(loading = true)
                    SessionStatus.NotAuthenticated -> _state.value = GateState(GateRoute.PhoneSignIn, null, loading = false)
                    // A failed refresh keeps the stored session: the read below decides (offline gives Retry, a 401 ends it).
                    is SessionStatus.Authenticated, SessionStatus.RefreshFailure -> refreshMe()
                }
            }
        }
    }

    /**
     * Runs [block] while holding the read lock, so no `/me` read and no route change happens inside it (a session that
     * arrives inside waits for the lock), then reads `/me` once. A sign-in uses it so the route goes from the sign-in
     * screen straight to its destination, never through an intermediate one. [block] must not call [refreshMe].
     */
    suspend fun <T> holdRouting(block: suspend () -> T): T {
        // The ticket is taken inside the lock: any read numbered above it started after the block ended.
        val (result, ticket) = readLock.withLock { block() to started }
        read(ticket)
        return result
    }

    /**
     * Reads `/me` again and re-derives the route. A failure keeps what was shown, or gives [GateRoute.Retry] when nothing was.
     * False when the read failed; true when the account was read (or a newer read already had it, or the session is gone and there is nothing to read).
     */
    suspend fun refreshMe(): Boolean = read(started)

    private suspend fun read(ticket: Long): Boolean =
        readLock.withLock {
            if (answeredFrom > ticket) return@withLock true
            val status = auth.session.value
            if (status == SessionStatus.NotAuthenticated || status == SessionStatus.Initializing) return@withLock true
            if (_state.value.me == null) _state.value = _state.value.copy(loading = true)
            val mine = ++started
            // The session this read is for: a sign-in that begins while it is in flight makes its answer stale.
            val stamp = auth.sessionStamp
            val me = try {
                api.me()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            // The session may have ended while the read was in flight: the NotAuthenticated state is already set.
            if (auth.session.value == SessionStatus.NotAuthenticated) return@withLock true
            // A new sign-in began while the read was in flight: the answer is about the session before (a `signed_out`
            // in it must not end the fresh session), and the new session's own read follows.
            if (auth.sessionStamp != stamp) return@withLock true
            // Access to this branch is off and nothing else is left to sign in with (D499): the session ends here, so the
            // sign-in screen explains it; the route follows from the session going away.
            if (me != null && me.branches.any { it.branch_id == pilotBranchId && it.staff_access_off == true && it.member_id == null }) {
                auth.endForAccessOff()
                return@withLock true
            }
            // A manager signed the person out of this branch (S03): their own sign-out, so the card stays and a new code is asked for.
            if (me != null && me.branches.any { it.branch_id == pilotBranchId && it.signed_out == true }) {
                auth.endForBranchSignedOut(stamp)
                return@withLock true
            }
            val before = _state.value
            _state.value = when {
                me != null -> nextRoute(GateInput.Loaded(me, pilotBranchId)).let { route ->
                    GateState(route, me, loading = false, branchId = pilotBranchId.takeIf { route == GateRoute.Home })
                }
                before.me != null -> before.copy(loading = false)
                else -> GateState(nextRoute(GateInput.MeFailed), null, loading = false)
            }
            if (me != null) answeredFrom = mine
            me != null
        }
}
