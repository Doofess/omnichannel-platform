package dev.omni.pilot.media

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ExpiryThrottleTest {
    @Test
    fun `allows one call per window`() {
        var now = 1_000L
        val throttle = ExpiryThrottle({ now })
        assertTrue(throttle.tryAcquire())
        now += 59_999
        assertFalse(throttle.tryAcquire())
        now += 1
        assertTrue(throttle.tryAcquire())
        assertFalse(throttle.tryAcquire())
    }

    @Test
    fun `the window is the parameter`() {
        var now = 0L
        val throttle = ExpiryThrottle({ now }, windowMs = 10)
        assertTrue(throttle.tryAcquire())
        now = 9
        assertFalse(throttle.tryAcquire())
        now = 10
        assertTrue(throttle.tryAcquire())
    }
}
