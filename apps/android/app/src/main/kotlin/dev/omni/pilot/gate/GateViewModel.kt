package dev.omni.pilot.gate

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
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
    private val memory: BranchMemory,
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

    // A sign-in that just happened asks for the branch even when one was used last, and a code asked for from the chooser
    // names the branch it was for. Both are used by the next read that answers with an account past the details form, and
    // dropped when the session goes. Plain fields: [freshSignIn] runs inside [holdRouting], which holds the read lock.
    @Volatile private var fresh = false
    @Volatile private var target: String? = null

    init {
        // A refusal that concerns one branch is answered here first (Review Focus 1): only the state of the branch in use decides.
        auth.setBranchEnded(::branchEnded)
        scope.launch {
            auth.session.collectLatest { status ->
                when (status) {
                    // supabase-kt sets Initializing on every stop of the app, and the screen must survive a trip to another app.
                    SessionStatus.Initializing -> if (_state.value.me == null) _state.value = _state.value.copy(loading = true)
                    SessionStatus.NotAuthenticated -> {
                        fresh = false
                        target = null
                        _state.value = GateState(GateRoute.PhoneSignIn, null, loading = false)
                    }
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
     * Marks the sign-in that is being taken: the next read asks for the branch when several are usable, and a [target]
     * that is usable opens at once. Call it inside [holdRouting], after the session was adopted.
     */
    fun freshSignIn(target: String? = null) {
        fresh = true
        this.target = target
    }

    /**
     * Reads `/me` again and re-derives the route. A failure keeps what was shown, or gives [GateRoute.Retry] when nothing was.
     * False when the read failed; true when the account was read (or a newer read already had it, or the session is gone and there is nothing to read).
     */
    suspend fun refreshMe(): Boolean = read(started)

    /** The person picked [branchId] in the chooser: remember it and open it, or read the account again when it is not usable in the last read. */
    suspend fun choose(branchId: String) {
        val opened = readLock.withLock {
            val me = _state.value.me ?: return@withLock true
            if (branchId in usableIn(me)) {
                // Stored only on the path that opens it: a branch that is not usable is stored by [decide] if the re-read opens it.
                rememberBranch(me.account_id, branchId)
                target = null
                _state.value = GateState(GateRoute.Home, me, loading = false, branchId = branchId)
                true
            } else {
                target = branchId
                false
            }
        }
        if (!opened) read(started)
    }

    /**
     * The answer to a refusal about one branch (`STAFF_ACCESS_OFF`, `MEMBER_NOW_STAFF`, `BRANCH_SIGNED_OUT`), installed with
     * [AuthRepository.setBranchEnded]: the account is read again and shown like any read ([decide]). True keeps the session: the
     * branch in use is still usable (the refusal was about a branch left before, Review Focus 1, or its roles changed), or another
     * branch is and the person returns to the chooser (with no notice: no text is approved for it, plan ruling 1). False
     * leaves the session to end the way the code always ended it, with nothing published.
     */
    @Suppress("UNUSED_PARAMETER")
    suspend fun branchEnded(code: String, stamp: Long): Boolean {
        // A refusal of the session before is not about this one.
        if (stamp != ApiProblem.NO_STAMP && stamp != auth.sessionStamp) return true
        // Listed at one branch only (or nothing known yet): there is no other branch to go to, so the session ends as it always
        // did, without waiting for a read that may be in flight.
        val known = _state.value.me
        if (known == null || gateOptions(known).size <= 1) return false
        return branchEndedRead()
    }

    private suspend fun branchEndedRead(): Boolean = readLock.withLock {
        val status = auth.session.value
        if (status == SessionStatus.NotAuthenticated || status == SessionStatus.Initializing) return@withLock false
        val mine = ++started
        val readStamp = auth.sessionStamp
        val me = try {
            api.me()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        } ?: return@withLock false
        if (auth.session.value == SessionStatus.NotAuthenticated) return@withLock true
        if (auth.sessionStamp != readStamp) return@withLock true
        // The same decision as any account read (Details first, the target, the chooser that stays, the branch in use ending), so the
        // fresh account is shown and the pending read is answered. Nothing usable left (Pending, or the session ending) is the
        // refusal's own business: publish nothing, answer nothing, and let the session end the way the code always ended it.
        val outcome = decide(me)
        if (outcome !is Outcome.Show || outcome.state.route == GateRoute.Pending || outcome.state.route == GateRoute.Retry) return@withLock false
        _state.value = outcome.state
        answeredFrom = mine
        if (outcome.state.route != GateRoute.Details) {
            fresh = false
            target = null
        }
        true
    }

    private fun usableIn(me: Me): List<String> =
        gateOptions(me).filter { it.state == BranchOptionState.Usable }.map { it.branchId }

    /** The branch last used is a convenience: a failing write never stops the screen. */
    private suspend fun rememberBranch(accountId: String, branchId: String) {
        try {
            memory.setLastBranch(accountId, branchId)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
        }
    }

    private sealed interface Outcome {
        data class Show(val state: GateState) : Outcome
        data object EndAccessOff : Outcome
        data object EndSignedOut : Outcome
    }

    /** What an account read leads to. The branch in use is read from the state now, after the answer came (a switch may have landed meanwhile). */
    private suspend fun decide(me: Me): Outcome {
        val st = _state.value
        val current = st.branchId.takeIf { st.route == GateRoute.Home }
        val onChooser = st.route == GateRoute.Chooser
        val fresh = fresh
        val target = target
        val last = try {
            memory.lastBranch(me.account_id)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }
        val options = gateOptions(me)
        val usable = options.filter { it.state == BranchOptionState.Usable }.map { it.branchId }
        // The branch in use ended (signed out, access off, gone) while another works: back to the chooser, session kept.
        val targetUsable = target != null && target in usable
        if (!me.profile_completion_required && current != null && !fresh && !targetUsable && current !in usable && usable.isNotEmpty()) {
            return Outcome.Show(GateState(GateRoute.Chooser, me, loading = false, branchId = null))
        }
        // The chooser stays up through a refresh, with the account just read, until the person picks: neither a stored last-used
        // branch nor the only usable branch left may take them off it. A usable target (a code asked for here) still opens, and
        // with nothing usable left the read below ends as it always did. The details form comes first.
        if (!me.profile_completion_required && onChooser && !targetUsable && usable.isNotEmpty()) {
            return Outcome.Show(GateState(GateRoute.Chooser, me, loading = false, branchId = null))
        }
        val d = nextGate(GateInput.Loaded(me, pilotBranchId, current, last, fresh, target))
        if (d.route == GateRoute.Pending) {
            // Nothing usable is left and a listed branch is signed out or has access off: the session ends as it always did (D499, S03).
            if (options.any { it.state == BranchOptionState.AccessOff }) return Outcome.EndAccessOff
            if (options.any { it.state == BranchOptionState.SignedOut }) return Outcome.EndSignedOut
        }
        if (d.route == GateRoute.Home && d.branchId != null && last != d.branchId) rememberBranch(me.account_id, d.branchId)
        return Outcome.Show(GateState(d.route, me, loading = false, branchId = d.branchId.takeIf { d.route == GateRoute.Home }))
    }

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
            val outcome = me?.let { decide(it) }
            when (outcome) {
                // Access to every branch is off (D499): the session ends here, so the sign-in screen explains it; the route
                // follows from the session going away.
                Outcome.EndAccessOff -> {
                    auth.endForAccessOff()
                    return@withLock true
                }
                // A manager signed the person out of the last branch (S03): their own sign-out, so the card stays and a new code is asked for.
                Outcome.EndSignedOut -> {
                    auth.endForBranchSignedOut(stamp)
                    return@withLock true
                }
                else -> {}
            }
            val before = _state.value
            _state.value = when {
                outcome is Outcome.Show -> outcome.state
                before.me != null -> before.copy(loading = false)
                else -> GateState(nextRoute(GateInput.MeFailed), null, loading = false)
            }
            if (outcome is Outcome.Show) {
                answeredFrom = mine
                // Used by the read that got past the details form; a read that failed keeps them for the retry.
                if (outcome.state.route != GateRoute.Details) {
                    fresh = false
                    target = null
                }
            }
            me != null
        }
}
