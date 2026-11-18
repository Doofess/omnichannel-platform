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
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Keeps the [store] current from the gate's `/me` answers (L19, D455): every answer with a verified number updates the
 * entry; an answer without one, and a signed-out state, change nothing. For staff it also keeps a small copy of the card
 * photo, fetched once per app process per account (a failed fetch is tried again on the next answer), and drops it once
 * an answer shows no staff role there. It keeps the branch's name the same way for anyone with a role there (D456).
 * Dropping either one also stops a download still in flight from writing it back, and lets a role that comes back fetch
 * it again. Each answer also writes the staff role the card shows (the role last worked as, falling back to the highest;
 * null for a member) and the person's own form of address, and a change of [roleChanges] while signed in updates the role
 * (a null emission, which is a sign-out clearing the stored role, changes nothing; D457). While [sessionEnded] is true
 * it does none of this, so an answer in flight when a session ends cannot undo the forgetting. Started once by the app
 * graph, never from a screen.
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
    private val roleChanges: Flow<ActingRole?> = emptyFlow(),
) {
    private val started = AtomicBoolean(false)
    private val fetched: MutableSet<String> = ConcurrentHashMap.newKeySet()
    private val branchRead: MutableSet<String> = ConcurrentHashMap.newKeySet()
    // The accounts whose last answer gave them a role (any role, or a staff role) at the branch: only they get a branch
    // name (or a staff photo) written. The lock orders those writes with the clearing, so a late answer cannot undo it.
    private val withRole: MutableSet<String> = ConcurrentHashMap.newKeySet()
    private val staffHere: MutableSet<String> = ConcurrentHashMap.newKeySet()
    private val cardLock = Mutex()

    fun start() {
        if (!started.compareAndSet(false, true)) return
        // An account the store no longer holds may fetch again when it returns, so its mark goes (replaced or forgotten).
        scope.launch {
            store.account.collect {
                val id = store.account.value?.accountId
                fetched.retainAll { it == id }
                branchRead.retainAll { it == id }
                withRole.retainAll { it == id }
                staffHere.retainAll { it == id }
            }
        }
        scope.launch {
            roleChanges.collect { role ->
                // A sign-out clears the stored role: that must not change the card.
                if (role == null || sessionEnded()) return@collect
                try {
                    val me = gate.value.me ?: return@collect
                    if (role !in rolesAt(me, pilotBranchId)) return@collect
                    // Under the lock, so it cannot fall between the gate handler's stored-role read and its write.
                    cardLock.withLock { store.setRole(me.account_id, role.takeIf { it.isStaff() }) }
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    // Nothing to show: the next `/me` answer writes the role again.
                }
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
                    // The stored-role read and the write happen under the lock, so a role switch (roleChanges) cannot land
                    // between them and be overwritten by the role read before it.
                    cardLock.withLock {
                        val acting = resolveActingRole(roles, storedRole())
                        val name = displayNameFor(me, pilotBranchId, acting)
                        // A session the server ended is being forgotten: this answer, already in flight, must not put the person back.
                        store.remember(me.account_id, phone, name, acting?.takeIf { it.isStaff() }, me.form_of_address, onlyIf = { !sessionEnded() })
                    }
                    if (sessionEnded()) return@collect
                    if (roles.isEmpty()) {
                        // Under the lock, so a read still in flight cannot write the name back afterwards; a role that
                        // comes back reads the name again.
                        cardLock.withLock {
                            withRole.remove(me.account_id)
                            branchRead.remove(me.account_id)
                            store.setBranch(me.account_id, null)
                        }
                    } else {
                        withRole.add(me.account_id)
                        if (branchRead.add(me.account_id)) {
                            val accountId = me.account_id
                            scope.launch { fetchBranch(accountId) }
                        }
                    }
                    val staffRole = roles.firstOrNull { it.isStaff() }
                    val hasStaffId = me.branches.firstOrNull { it.branch_id == pilotBranchId }?.staff_id != null
                    if (hasStaffId && staffRole != null) {
                        staffHere.add(me.account_id)
                        if (fetched.add(me.account_id)) {
                            val accountId = me.account_id
                            scope.launch { fetchPhoto(accountId, staffRole) }
                        }
                    } else {
                        // No longer staff here: the old staff photo goes (remember() keeps it for the same account), a
                        // download still in flight writes nothing, and a staff role that comes back fetches again.
                        cardLock.withLock {
                            staffHere.remove(me.account_id)
                            fetched.remove(me.account_id)
                            store.setPhoto(me.account_id, null)
                        }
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
                // Only while the last answer still gives the account a role there (see the clearing in start()).
                is BranchAnswer.Found -> cardLock.withLock { if (accountId in withRole) store.setBranch(accountId, answer.name) }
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
                is PhotoAnswer.Found -> cardLock.withLock { if (accountId in staffHere) store.setPhoto(accountId, answer.jpeg) }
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
