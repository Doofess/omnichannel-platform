package dev.omni.pilot.api

import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class TimingInterceptorTest {
    private lateinit var server: MockWebServer

    @Before fun start() {
        server = MockWebServer()
        server.start()
    }

    @After fun stop() {
        server.close()
    }

    private fun get(logged: MutableList<String>, serverTiming: String?): Unit {
        val b = MockResponse.Builder().code(200).body("""{"phone":"+972501234567"}""")
        if (serverTiming != null) b.addHeader("Server-Timing", serverTiming)
        server.enqueue(b.build())
        val client = OkHttpClient.Builder().addInterceptor(TimingInterceptor { logged += it }).build()
        val req = Request.Builder().url(server.url("/api/v1/branches/b1/members?q=secretterm&limit=50"))
            .header("Authorization", "Bearer tok-abc123").header("X-Acting-Role", "manager").build()
        client.newCall(req).execute().use { it.body.string() }
    }

    @Test fun `the log line has method, path, status, ms and Server-Timing, and no query string or header values`() {
        val logged = mutableListOf<String>()
        get(logged, "db;dur=12.5, auth;dur=3")
        val line = logged.single()
        val m = Regex("""^GET /api/v1/branches/b1/members 200 (\d+)ms st=db;dur=12\.5, auth;dur=3$""").find(line)
        assertTrue(line, m != null)
        assertFalse(line.contains("secretterm"))
        assertFalse(line.contains("?"))
        assertFalse(line.contains("tok-abc123"))
        assertFalse(line.contains("Bearer"))
        assertFalse(line.contains("manager"))
        assertFalse(line.contains("972501234567"))
    }

    @Test fun `a missing Server-Timing shows a dash`() {
        val logged = mutableListOf<String>()
        get(logged, null)
        assertTrue(logged.single().endsWith(" st=-"))
    }
}
