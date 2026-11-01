package dev.omni.pilot.auth

import dev.omni.pilot.api.ApiNetworkError
import dev.omni.pilot.api.ApiProblem
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class IdempotentCallTest {
    private var n = 0
    private val calls = IdempotentCall { "key-${++n}" }

    private suspend fun fail(e: Throwable, signature: String = "a"): String {
        var used = ""
        try {
            calls.run(signature) { used = it; throw e }
        } catch (_: Throwable) {
        }
        return used
    }

    private suspend fun ok(signature: String = "a"): String = calls.run(signature) { it }

    @Test fun `reuses the key after a network error`() = runBlocking {
        val first = fail(ApiNetworkError("down"))
        assertEquals(first, ok())
    }

    @Test fun `reuses after a 5xx and OPERATION_IN_PROGRESS`() = runBlocking {
        val first = fail(ApiProblem(503, "TEMPORARILY_UNAVAILABLE"))
        assertEquals(first, fail(ApiProblem(409, "OPERATION_IN_PROGRESS")))
        assertEquals(first, ok())
    }

    @Test fun `mints a new key after success, after a 4xx and after CODE_UNAVAILABLE`() = runBlocking {
        val first = ok()
        assertNotEquals(first, ok())
        val rejected = fail(ApiProblem(422, "INVALID_REQUEST"))
        assertNotEquals(rejected, ok())
        val unavailable = fail(ApiProblem(503, "CODE_UNAVAILABLE"))
        assertNotEquals(unavailable, ok())
    }

    @Test fun `a different signature gets a different key`() = runBlocking {
        val first = fail(ApiNetworkError("down"), "a")
        assertNotEquals(first, ok("b"))
    }
}
