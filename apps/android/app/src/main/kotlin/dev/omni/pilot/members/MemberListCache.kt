package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Member
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.launch

/** One kept list belongs to one account, at one branch, acting in one role (D380): a person's roles never see each other's list. */
data class MemberListKey(val accountId: String, val branchId: String, val role: ActingRole)

/**
 * The last opening rows of the Members list, kept in this process only (L28, D470): nothing is written to disk, preferences,
 * the database or the keystore, so after Android ends the app process the list is gone and the first open waits for the
 * server. [clear] (sign-out, session end) bumps a generation; a [put] that began in an older generation is ignored, so a
 * read that was in flight when the account left is never kept. Thread-safe.
 */
class MemberListCache {
    private val lock = Any()
    private val lists = HashMap<MemberListKey, List<Member>>()
    private var generation = 0L

    fun get(key: MemberListKey): List<Member>? = synchronized(lock) { lists[key] }

    /** The generation to pass to [put] when a read starts. */
    fun generation(): Long = synchronized(lock) { generation }

    fun put(key: MemberListKey, rows: List<Member>, generation: Long) {
        synchronized(lock) { if (generation == this.generation) lists[key] = rows.toList() }
    }

    /** Drops one key (the server refused the refresh: the rows are no longer this person's to see). */
    fun remove(key: MemberListKey) {
        synchronized(lock) { lists.remove(key) }
    }

    fun clear() {
        synchronized(lock) {
            generation += 1
            lists.clear()
        }
    }
}

/** Empties [lists] whenever [sessionEnded] turns true: a session the auth kit ends by itself never runs the sign-out hooks. */
fun clearMemberListsOnSessionEnd(sessionEnded: Flow<Boolean>, lists: MemberListCache, scope: CoroutineScope) {
    scope.launch {
        sessionEnded.collect { ended -> if (ended) lists.clear() }
    }
}
