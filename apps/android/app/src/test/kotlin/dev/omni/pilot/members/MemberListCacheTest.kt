package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.appointments.member.MemberFixtures
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MemberListCacheTest {
    private fun row(id: String): Member = OmniJson.json.decodeFromString(Member.serializer(), MemberFixtures.member(id = id))
    private val key = MemberListKey("a1", "b1", ActingRole.trainer)

    private suspend fun waitUntilEmpty(cache: MemberListCache) {
        val until = System.currentTimeMillis() + 5_000
        while (cache.get(key) != null && System.currentTimeMillis() < until) delay(10)
    }

    @Test fun `keys keep account, branch and role apart`() {
        val cache = MemberListCache()
        cache.put(key, listOf(row("m1")), cache.generation())
        assertEquals(listOf("m1"), cache.get(key)!!.map { it.id })
        assertNull(cache.get(key.copy(accountId = "a2")))
        assertNull(cache.get(key.copy(branchId = "b2")))
        assertNull(cache.get(key.copy(role = ActingRole.consultant)))
    }

    @Test fun `clear empties every list`() {
        val cache = MemberListCache()
        val other = key.copy(role = ActingRole.manager)
        cache.put(key, listOf(row("m1")), cache.generation())
        cache.put(other, listOf(row("m2")), cache.generation())
        cache.clear()
        assertNull(cache.get(key))
        assertNull(cache.get(other))
    }

    @Test fun `a put from before clear is ignored`() {
        val cache = MemberListCache()
        val started = cache.generation()
        cache.clear()
        cache.put(key, listOf(row("m1")), started)
        assertNull(cache.get(key))
        cache.put(key, listOf(row("m2")), cache.generation())
        assertEquals(listOf("m2"), cache.get(key)!!.map { it.id })
    }

    @Test fun `session end clears`() = runBlocking {
        val cache = MemberListCache()
        cache.put(key, listOf(row("m1")), cache.generation())
        val ended = MutableStateFlow(false)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            clearMemberListsOnSessionEnd(ended, cache, scope)
            delay(200)
            assertTrue("nothing ended yet", cache.get(key) != null)
            ended.value = true
            waitUntilEmpty(cache)
            assertNull(cache.get(key))
        } finally {
            scope.cancel()
        }
        // A session that was already over when the app started clears too.
        cache.put(key, listOf(row("m1")), cache.generation())
        val scope2 = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            clearMemberListsOnSessionEnd(MutableStateFlow(true), cache, scope2)
            waitUntilEmpty(cache)
            assertNull(cache.get(key))
        } finally {
            scope2.cancel()
        }
    }

    @Test fun `a new MemberListCache starts empty`() {
        MemberListCache().put(key, listOf(row("m1")), 0)
        assertNull("nothing survives the instance, so nothing is on disk", MemberListCache().get(key))
    }
}
