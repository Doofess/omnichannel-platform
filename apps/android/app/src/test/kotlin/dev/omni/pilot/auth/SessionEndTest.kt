package dev.omni.pilot.auth

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionEndTest {
    @Test fun `UNAUTHENTICATED and SESSION_REVOKED end the session, others do not`() {
        assertTrue(endsSession("UNAUTHENTICATED"))
        assertTrue(endsSession("SESSION_REVOKED"))
        assertFalse(endsSession("FORBIDDEN"))
        assertFalse(endsSession("RATE_LIMITED"))
        assertFalse(endsSession("TEMPORARILY_UNAVAILABLE"))
        assertFalse(endsSession(""))
    }
}
