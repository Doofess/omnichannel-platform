package dev.omni.pilot.auth

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.Assert.assertEquals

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

    @Test fun `MEMBER_NOW_STAFF ends the session with the now-staff reason`() {
        assertTrue(endsSession("MEMBER_NOW_STAFF"))
        assertEquals(SessionEndReason.NowStaff, endReasonOf("MEMBER_NOW_STAFF"))
        assertEquals(SessionEndReason.AccessOff, endReasonOf("STAFF_ACCESS_OFF"))
        assertEquals(SessionEndReason.Revoked, endReasonOf("SESSION_REVOKED"))
    }
}
