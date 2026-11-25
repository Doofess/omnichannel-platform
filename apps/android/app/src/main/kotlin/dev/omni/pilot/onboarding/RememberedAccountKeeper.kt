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
 * entry; an answer without one, and a signed-out state, change nothing. The branch is the gate's ([branchOf]), so the card's
 * name, photo and role are those of the branch the person works in, and a switch reads the new branch's. For staff it also keeps a small copy of the card
 * photo, fetched once per app process per account (a failed fetch is tried again on the next answer), and drops it once
 * an answer shows no staff role there. It keeps the branch's name the same way for anyone with a role there (D456).
 * Dropping either one also stops a download still in flight from writing it back, and lets a role that comes back fetch
 * it again. Each answer also writes the staff role the card shows (the role last worked as, falling back to the highest;
 * null for a member) and the person's own form of address, and a change of [roleChanges] while signed in updates the role
 * (a null emission, which is nobody being signed in, changes nothing; D457). While [sessionEnded] is true
 * it does none of this, so an answer in flight when a session ends cannot undo the forgetting. Started once by the app
 * graph, never from a screen.
 */
class RememberedAccountKeeper(
    private val gate: StateFlow<GateState>,
    private val store: RememberedAccountStore,
    private val photos: RememberedPhotoSource,
    private val branches: RememberedBranchSource,
    private val storedRole: suspend (accountId: String, branchId: String) -> ActingRole?,
    private val branchOf: (GateState) -> String,
    private val scope: CoroutineScope,
    private val sessionEnded: () -> Boolean = { false },
    private val roleChanges: Flow<ActingRole?> = emptyFlow(),
) {
    private val started = AtomicBoolean(false)
    private val fetched: MutableSet<String> = ConcurrentHashMap.newKeySet()
    private val branchRead: MutableSet<String> = ConcurrentHashMap.newKeySet()
    // The marks are keyed "account|branch". The accounts whose last answer gave them a role (any role, or a staff role) at the
    // branch: only they get a branch name (or a staff photo) written. The lock orders those writes with the clearing, so a late answer cannot undo it.
    private val withRole: MutableSet<String> = ConcurrentHashMap.newKeySet()
    private val staffHere: MutableSet<String> = ConcurrentHashMap.newKeySet()
    private val cardLock = Mutex()

    fun start() {
        if (!started.compareAndSet(false, true)) return
        // An account the store no longer holds may fetch again when it returns, so its mark goes (replaced or forgotten).
        scope.launch {
            store.account.collect {
                val id = store.account.value?.accountId
                fetched.retainAll { id != null && it.startsWith("$id|") }
                branchRead.retainAll { id != null && it.startsWith("$id|") }
                withRole.retainAll { id != null && it.startsWith("$id|") }
                staffHere.retainAll { id != null && it.startsWith("$id|") }
            }
        }
        scope.launch {
            roleChanges.collect { role ->
                // A sign-out clears the stored role: that must not change the card.
                if (role == null || sessionEnded()) return@collect
                try {
                    val me = gate.value.me ?: return@collect
                    if (role !in rolesAt(me, branchOf(gate.value))) return@collect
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
                    val branchId = branchOf(state)
                    val accountId = me.account_id
                    val mark = "$accountId|$branchId"
                    // A switch leaves the marks of the branch before: coming back reads its name and photo again, and an answer
                    // still in flight for it writes nothing.
                    val others = { key: String -> key.startsWith("$accountId|") && key != mark }
                    cardLock.withLock {
                        branchRead.removeAll(others)
                        withRole.removeAll(others)
                        fetched.removeAll(others)
                        staffHere.removeAll(others)
                    }
                    val roles = rolesAt(me, branchId)
                    // The stored-role read and the write happen under the lock, so a role switch (roleChanges) cannot land
                    // between them and be overwritten by the role read before it.
                    cardLock.withLock {
                        val acting = resolveActingRole(roles, storedRole(accountId, branchId))
                        val name = displayNameFor(me, branchId, acting)
                        // A session the server ended is being forgotten: this answer, already in flight, must not put the person back.
                        store.remember(me.account_id, phone, name, acting?.takeIf { it.isStaff() }, me.form_of_address, onlyIf = { !sessionEnded() })
                    }
                    if (sessionEnded()) return@collect
                    if (roles.isEmpty()) {
                        // Under the lock, so a read still in flight cannot write the name back afterwards; a role that
                        // comes back reads the name again.
                        cardLock.withLock {
                            withRole.remove(mark)
                            branchRead.remove(mark)
                            store.setBranch(accountId, null)
                        }
                    } else {
                        withRole.add(mark)
                        if (branchRead.add(mark)) {
                            scope.launch { fetchBranch(accountId, branchId) }
                        }
                    }
                    val staffRole = roles.firstOrNull { it.isStaff() }
                    val hasStaffId = me.branches.firstOrNull { it.branch_id == branchId }?.staff_id != null
                    if (hasStaffId && staffRole != null) {
                        staffHere.add(mark)
                        if (fetched.add(mark)) {
                            scope.launch { fetchPhoto(accountId, branchId, staffRole) }
                        }
                    } else {
                        // No longer staff here: the old staff photo goes (remember() keeps it for the same account), a
                        // download still in flight writes nothing, and a staff role that comes back fetches again.
                        cardLock.withLock {
                            staffHere.remove(mark)
                            fetched.remove(mark)
                            store.setPhoto(accountId, null)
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

    private suspend fun fetchBranch(accountId: String, branchId: String) {
        val mark = "$accountId|$branchId"
        try {
            when (val answer = branches.fetch(branchId)) {
                // Only while the last answer still gives the account a role there (see the clearing in start()).
                is BranchAnswer.Found -> cardLock.withLock { if (mark in withRole) store.setBranch(accountId, answer.name) }
                // No answer: the stored name stays and the next `/me` answer tries again.
                BranchAnswer.Failed -> branchRead.remove(mark)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            branchRead.remove(mark)
        }
        if (store.account.value?.accountId != accountId) branchRead.remove(mark)
    }

    private suspend fun fetchPhoto(accountId: String, branchId: String, role: ActingRole) {
        val mark = "$accountId|$branchId"
        try {
            when (val answer = photos.fetch(branchId, role)) {
                is PhotoAnswer.Found -> cardLock.withLock { if (mark in staffHere) store.setPhoto(accountId, answer.jpeg) }
                PhotoAnswer.None -> cardLock.withLock { if (mark in staffHere) store.setPhoto(accountId, null) }
                // No answer: the stored photo stays and the next `/me` answer tries again.
                PhotoAnswer.Failed -> fetched.remove(mark)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // As a failed download: the stored photo stays and the next `/me` answer tries again.
            fetched.remove(mark)
        }
        // The answer landed nowhere because another account is remembered now: this account may fetch again if it returns.
        if (store.account.value?.accountId != accountId) fetched.remove(mark)
    }
}
