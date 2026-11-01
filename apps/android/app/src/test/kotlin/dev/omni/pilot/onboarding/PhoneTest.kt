package dev.omni.pilot.onboarding

import dev.omni.pilot.api.ApiProblem
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PhoneTest {
    @Test fun `israeli local and international spellings all give the same E164`() {
        for (raw in listOf("0500009999", "050-000 9999", "+972 50-000-9999", "+9720500009999", "(050) 000.9999", "972500009999")) {
            assertEquals(raw, "+972500009999", normalizePhone(raw))
        }
    }

    @Test fun `a number that is not a phone number is null`() {
        assertNull(normalizePhone("12345"))
        assertNull(normalizePhone(""))
        assertNull(normalizePhone("+0123456789"))
        assertNull(normalizePhone("+972abc"))
    }

    @Test fun `another country code is kept as typed`() {
        assertEquals("+14155552671", normalizePhone("+1 (415) 555-2671"))
    }

    @Test fun `secondsUntil rounds up and falls back when missing, past or too far`() {
        val now = 1_000_000_000_000L
        fun iso(plusMs: Long) = java.time.Instant.ofEpochMilli(now + plusMs).toString()
        assertEquals(90, secondsUntil(iso(90_000), now))
        assertEquals(2, secondsUntil(iso(1_001), now))
        assertEquals(60, secondsUntil(iso(-5_000), now))
        assertEquals(60, secondsUntil(iso(601_000), now))
        assertEquals(600, secondsUntil(iso(600_000), now))
        assertEquals(60, secondsUntil("not a date", now))
        assertEquals(60, secondsUntil(null, now))
    }

    @Test fun `retryAfter uses the server's seconds, otherwise 60`() {
        assertEquals(42, retryAfter(ApiProblem(429, "RATE_LIMITED", retryAfterSeconds = 42)))
        assertEquals(60, retryAfter(ApiProblem(429, "RATE_LIMITED")))
        assertEquals(60, retryAfter(ApiProblem(429, "RATE_LIMITED", retryAfterSeconds = 0)))
    }
}
