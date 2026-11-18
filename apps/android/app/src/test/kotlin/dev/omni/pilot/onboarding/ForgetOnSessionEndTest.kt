package dev.omni.pilot.onboarding

import dev.omni.pilot.auth.InMemoryRememberedAccountStore
import dev.omni.pilot.auth.RememberedAccount
import dev.omni.pilot.auth.RememberedAccountStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ForgetOnSessionEndTest {
    private val entry = RememberedAccount("a1", "+972509700001", "Dana", byteArrayOf(1, 2, 3))

    private suspend fun waitFor(what: String, check: () -> Boolean) {
        val until = System.nanoTime() + 5_000_000_000L
        while (!check() && System.nanoTime() < until) delay(20)
        assertTrue(what, check())
    }

    private fun withScope(block: suspend (CoroutineScope) -> Unit) = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            block(scope)
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun `a session the server ends forgets the remembered account`() = withScope { scope ->
        val store = InMemoryRememberedAccountStore(entry)
        val ended = MutableStateFlow(false)
        forgetRememberedOnSessionEnd(ended, store, scope)
        delay(200)
        assertEquals("nothing ended yet", entry, store.account.value)
        ended.value = true
        waitFor("the card is still remembered") { store.account.value == null }
    }

    @Test
    fun `a session that was already over when the app started forgets it`() = withScope { scope ->
        val store = InMemoryRememberedAccountStore(entry)
        forgetRememberedOnSessionEnd(MutableStateFlow(true), store, scope)
        waitFor("the card is still remembered") { store.account.value == null }
    }

    @Test
    fun `a failing store neither escapes nor stops the watch`() = withScope { scope ->
        val inner = InMemoryRememberedAccountStore(entry)
        var calls = 0
        val failing = object : RememberedAccountStore by inner {
            override val account: StateFlow<RememberedAccount?> get() = inner.account

            override suspend fun forget() {
                calls++
                if (calls == 1) error("disk full") else inner.forget()
            }
        }
        val ended = MutableStateFlow(true)
        forgetRememberedOnSessionEnd(ended, failing, scope)
        waitFor("forget was not tried") { calls == 1 }
        assertEquals(entry, inner.account.value)
        ended.value = false
        // A state flow hands a slow collector only the latest value: let it see the false before the next end.
        delay(200)
        ended.value = true
        waitFor("the second end did not forget") { inner.account.value == null }
        assertNull(inner.account.value)
    }
}
