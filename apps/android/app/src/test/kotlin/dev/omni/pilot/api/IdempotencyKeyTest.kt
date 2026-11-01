package dev.omni.pilot.api

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class IdempotencyKeyTest {
    @Test fun `keys are 32 lowercase hex and distinct`() {
        val keys = List(1000) { newIdempotencyKey() }
        val re = Regex("^[0-9a-f]{32}$")
        assertTrue(keys.all { re.matches(it) })
        assertEquals(1000, keys.toSet().size)
    }
}
