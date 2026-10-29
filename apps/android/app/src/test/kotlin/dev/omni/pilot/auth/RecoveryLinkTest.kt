package dev.omni.pilot.auth

import android.net.Uri
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class RecoveryLinkTest {
    private fun parse(s: String) = RecoveryLink.parse(Uri.parse(s))

    @Test fun `parses the implicit fragment form`() {
        val link = parse("omnipilot://reset-password#access_token=a&refresh_token=r&type=recovery")
        assertNotNull(link)
        assertEquals(RecoveryLink.Kind.recovery, link!!.kind)
        assertEquals("a", link.accessToken)
        assertEquals("r", link.refreshToken)
        assertNull(link.code)
        assertNull(link.error)
    }

    @Test fun `parses the pkce code form`() {
        val link = parse("omnipilot://reset-password?code=xyz")!!
        assertEquals(RecoveryLink.Kind.recovery, link.kind)
        assertEquals("xyz", link.code)
        assertNull(link.accessToken)
    }

    @Test fun `the confirm host is a signup link`() {
        val link = parse("omnipilot://confirm?code=c1")!!
        assertEquals(RecoveryLink.Kind.signup, link.kind)
        assertEquals("c1", link.code)
    }

    @Test fun `an error fragment yields error`() {
        val link = parse("omnipilot://reset-password#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid")!!
        assertEquals("otp_expired", link.error)
        assertNull(link.accessToken)
    }

    @Test fun `an error without a code falls back to the error name`() {
        assertEquals("access_denied", parse("omnipilot://confirm?error=access_denied")!!.error)
    }

    @Test fun `a malformed escape is not a link`() {
        assertNull(parse("omnipilot://confirm?code=%zz"))
        assertNull(parse("omnipilot://reset-password#access_token=%"))
        assertNull(parse("omnipilot://confirm?%zz=1"))
    }

    @Test fun `a foreign host is not a link`() {
        assertNull(parse("omnipilot://other"))
        assertNull(parse("https://reset-password/?code=x"))
    }
}
