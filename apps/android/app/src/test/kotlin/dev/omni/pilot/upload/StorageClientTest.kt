package dev.omni.pilot.upload

import okhttp3.Authenticator
import okhttp3.CookieJar
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StorageClientTest {
    private val tail = "/storage/v1/object/upload/sign/media/a?token=t"

    @Test
    fun `https Storage links and the three local hosts are upload links`() {
        assertTrue(isUploadUrl("https://x.supabase.co$tail"))
        assertTrue(isUploadUrl("http://127.0.0.1:54321$tail"))
        assertTrue(isUploadUrl("http://localhost:54321$tail"))
        assertTrue(isUploadUrl("http://10.0.2.2:54321$tail"))
    }

    @Test
    fun `other hosts over http, other paths, other schemes and junk are refused`() {
        assertFalse(isUploadUrl("http://evil.example$tail"))
        assertFalse(isUploadUrl("http://127.0.0.1.evil.example$tail"))
        assertFalse(isUploadUrl("https://x/storage/v1/object/sign/media/a?token=t"))
        assertFalse(isUploadUrl("ftp://x.supabase.co$tail"))
        assertFalse(isUploadUrl("https://x.supabase.co/other"))
        assertFalse(isUploadUrl("not a url"))
        assertFalse(isUploadUrl(""))
    }

    @Test
    fun `the Storage client carries nothing of ours and follows no redirect`() {
        val c = storageClient()
        assertTrue(c.interceptors.isEmpty())
        assertTrue(c.networkInterceptors.isEmpty())
        assertEquals(CookieJar.NO_COOKIES, c.cookieJar)
        assertEquals(Authenticator.NONE, c.authenticator)
        assertEquals(Authenticator.NONE, c.proxyAuthenticator)
        assertFalse(c.followRedirects)
        assertFalse(c.followSslRedirects)
        assertEquals(60_000, c.callTimeoutMillis)
    }
}
