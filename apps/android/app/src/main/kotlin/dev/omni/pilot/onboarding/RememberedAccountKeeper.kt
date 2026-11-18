package dev.omni.pilot.onboarding

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.auth.RememberedAccountStore
import dev.omni.pilot.gate.GateState
import dev.omni.pilot.gate.resolveActingRole
import dev.omni.pilot.gate.rolesAt
import dev.omni.pilot.home.displayNameFor
import dev.omni.pilot.staff.isStaff
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/**
 * Keeps the [store] current from the gate's `/me` answers (L19, D455): every answer with a verified number updates the
 * entry; an answer without one, and a signed-out state, change nothing. For staff it also keeps a small copy of the card
 * photo, fetched at most once per app process per account (a failed fetch is tried again on the next answer), and drops
 * it once an answer shows no staff role there. While [sessionEnded] is true it does none of this, so an answer in flight
 * when a session ends cannot undo the forgetting. Started once by the app graph, never from a screen.
 */
class RememberedAccountKeeper(
    private val gate: StateFlow<GateState>,
    private val store: RememberedAccountStore,
    private val photos: RememberedPhotoSource,
    private val branches: RememberedBranchSource,
    private val storedRole: suspend () -> ActingRole?,
    private val pilotBranchId: String,
    private val scope: CoroutineScope,
    private val sessionEnded: () -> Boolean = { false },
) {
    private val started = AtomicBoolean(false)
    private val fetched: MutableSet<String> = ConcurrentHashMap.newKeySet()
    private val branchRead: MutableSet<String> = ConcurrentHashMap.newKeySet()

    fun start() {
        if (!started.compareAndSet(false, true)) return
        // An account the store no longer holds may fetch again when it returns, so its mark goes (replaced or forgotten).
        scope.launch {
            store.account.collect {
                val id = store.account.value?.accountId
                fetched.retainAll { it == id }
                branchRead.retainAll { it == id }
            }
        }
        scope.launch {
            gate.collect { state ->
                val me = state.me ?: return@collect
                val phone = me.verified_phone_e164?.takeIf { it.isNotBlank() } ?: return@collect
                // Remembering is a convenience: a failure (the Keystore refusing to seal) must never reach sign-in, crash
                // the app through the app scope, or stop this collector for later answers.
                try {
                    val roles = rolesAt(me, pilotBranchId)
                    val name = displayNameFor(me, pilotBranchId, resolveActingRole(roles, storedRole()))
                    // A session the server ended is being forgotten: this answer, already in flight, must not put the person back.
                    store.remember(me.account_id, phone, name, onlyIf = { !sessionEnded() })
                    if (sessionEnded()) return@collect
                    if (roles.isEmpty()) {
                        store.setBranch(me.account_id, null)
                    } else if (branchRead.add(me.account_id)) {
                        val accountId = me.account_id
                        scope.launch { fetchBranch(accountId) }
                    }
                    val staffRole = roles.firstOrNull { it.isStaff() }
                    val hasStaffId = me.branches.firstOrNull { it.branch_id == pilotBranchId }?.staff_id != null
                    if (hasStaffId && staffRole != null) {
                        if (fetched.add(me.account_id)) {
                            val accountId = me.account_id
                            scope.launch { fetchPhoto(accountId, staffRole) }
                        }
                    } else {
                        // No longer staff here: the old staff photo goes (remember() keeps it for the same account).
                        store.setPhoto(me.account_id, null)
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    // Nothing to show: the next `/me` answer tries again.
                }
            }
        }
    }

    private suspend fun fetchBranch(accountId: String) {
        try {
            when (val answer = branches.fetch(pilotBranchId)) {
                is BranchAnswer.Found -> store.setBranch(accountId, answer.name)
                // No answer: the stored name stays and the next `/me` answer tries again.
                BranchAnswer.Failed -> branchRead.remove(accountId)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            branchRead.remove(accountId)
        }
        if (store.account.value?.accountId != accountId) branchRead.remove(accountId)
    }

    private suspend fun fetchPhoto(accountId: String, role: ActingRole) {
        try {
            when (val answer = photos.fetch(pilotBranchId, role)) {
                is PhotoAnswer.Found -> store.setPhoto(accountId, answer.jpeg)
                PhotoAnswer.None -> store.setPhoto(accountId, null)
                // No answer: the stored photo stays and the next `/me` answer tries again.
                PhotoAnswer.Failed -> fetched.remove(accountId)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // As a failed download: the stored photo stays and the next `/me` answer tries again.
            fetched.remove(accountId)
        }
        // The answer landed nowhere because another account is remembered now: this account may fetch again if it returns.
        if (store.account.value?.accountId != accountId) fetched.remove(accountId)
    }
}
