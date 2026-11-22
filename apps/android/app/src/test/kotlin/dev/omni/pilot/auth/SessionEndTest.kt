package dev.omni.pilot.auth

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionEndTest {
    @Test fun `UNAUTHENTICATED, SESSION_REVOKED and STAFF_ACCESS_OFF end the session, others do not`() {
        assertTrue(endsSession("UNAUTHENTICATED"))
        assertTrue(endsSession("SESSION_REVOKED"))
        assertTrue(endsSession("STAFF_ACCESS_OFF"))
        assertFalse(endsSession("PROVIDER_ACCESS_OFF"))
        assertFalse(endsSession("FORBIDDEN"))
        assertFalse(endsSession("RATE_LIMITED"))
        assertFalse(endsSession("TEMPORARILY_UNAVAILABLE"))
        assertFalse(endsSession(""))
    }
}
