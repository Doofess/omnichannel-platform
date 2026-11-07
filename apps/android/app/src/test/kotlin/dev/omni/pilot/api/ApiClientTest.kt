package dev.omni.pilot.api

import dev.omni.pilot.api.model.Me
import dev.omni.pilot.api.model.Client
import dev.omni.pilot.api.model.Locale
import dev.omni.pilot.api.model.SignInCodeBody
import dev.omni.pilot.api.model.SignInVerifyBody
import dev.omni.pilot.api.model.SignoutBody
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

class ApiClientTest {
    private lateinit var server: MockWebServer
    private val problems = mutableListOf<ApiProblem>()

    @Before fun start() {
        server = MockWebServer()
        server.start()
    }

    @After fun stop() {
        server.close()
    }

    private fun client(token: String? = "jwt-1", timeoutMs: Long = 30_000, onProblem: (ApiProblem) -> Unit = { problems += it }) = ApiClient(
        baseUrl = server.url("/").toString(),
        client = OkHttpClient(),
        tokens = { token },
        newKey = { "k".repeat(32) },
        onProblem = onProblem,
        timeoutMs = timeoutMs,
    )

    private fun ok(body: String) = MockResponse.Builder().code(200).body(body).build()

    private val notificationJson =
        """{"id":"n1","kind":"appointment","title":"t","body":"b","target":{"kind":"appointment","id":"a1"},"created_at":"x","read_at":null}"""

    @Test fun `sends bearer, acting role and idempotency key with the exact header names`() = runBlocking {
        server.enqueue(ok("""{"data":{"id":"n1","read_at":"x"},"request_id":"r"}"""))
        client().markNotificationRead("b1", ActingRole.member, "n1", Mutation("k".repeat(32)))
        val req = server.takeRequest()
        assertEquals("POST", req.method)
        assertEquals("/api/v1/branches/b1/me/notifications/n1/read", req.url.encodedPath)
        assertEquals("Bearer jwt-1", req.headers["authorization"])
        assertEquals("member", req.headers["x-acting-role"])
        assertEquals("k".repeat(32), req.headers["idempotency-key"])
        assertEquals("application/json", req.headers["accept"])
        server.enqueue(ok("""{"data":{"session":{"access_token":"a","refresh_token":"r","expires_in":3600},"account_id":"a1"},"request_id":"r"}"""))
        client().signInVerify("c 1", SignInVerifyBody(code = "123456", install_id = "i1"))
        val post = server.takeRequest()
        assertEquals("application/json", post.headers["content-type"])
        assertEquals("/api/v1/auth/sign-in/codes/c%201/verify", post.url.encodedPath)
        assertEquals("""{"code":"123456","install_id":"i1"}""", post.body!!.utf8())
        // A public route: no bearer, but still an idempotency key.
        assertNull(post.headers["authorization"])
        assertEquals("k".repeat(32), post.headers["idempotency-key"])
    }

    @Test fun `the code request is public and keeps the caller's idempotency key`() = runBlocking {
        server.enqueue(ok("""{"data":{"challenge_id":"c1","expires_at":"x","resend_after":"y"},"request_id":"r"}"""))
        client().signInStartCode(SignInCodeBody("+972509700001", "i1", Locale.he, Client.android), Mutation("m".repeat(32)))
        val post = server.takeRequest()
        assertEquals("/api/v1/auth/sign-in/codes", post.url.encodedPath)
        assertNull(post.headers["authorization"])
        assertEquals("m".repeat(32), post.headers["idempotency-key"])
        assertEquals("""{"phone_e164":"+972509700001","install_id":"i1","locale":"he","client":"android"}""", post.body!!.utf8())
    }

    @Test fun `a problem body becomes ApiProblem with code and retry_after_seconds and calls onProblem`() = runBlocking {
        server.enqueue(MockResponse.Builder().code(429).body("""{"code":"RATE_LIMITED","retry_after_seconds":42,"request_id":"r9"}""").build())
        try {
            client().me()
            fail("expected ApiProblem")
        } catch (p: ApiProblem) {
            assertEquals(429, p.status)
            assertEquals("RATE_LIMITED", p.code)
            assertEquals(42, p.retryAfterSeconds)
            assertEquals("r9", p.requestId)
        }
        assertEquals(1, problems.size)
    }

    @Test fun `a throwing onProblem hook does not hide the problem`() = runBlocking {
        server.enqueue(MockResponse.Builder().code(401).body("""{"code":"UNAUTHENTICATED"}""").build())
        try {
            client(onProblem = { error("hook") }).me()
            fail("expected ApiProblem")
        } catch (p: ApiProblem) {
            assertEquals("UNAUTHENTICATED", p.code)
        }
    }

    @Test fun `a non-problem failure becomes TEMPORARILY_UNAVAILABLE`() = runBlocking {
        server.enqueue(MockResponse.Builder().code(502).body("<html>bad gateway</html>").build())
        try {
            client().me()
            fail("expected ApiProblem")
        } catch (p: ApiProblem) {
            assertEquals(502, p.status)
            assertEquals("TEMPORARILY_UNAVAILABLE", p.code)
        }
    }

    @Test fun `a body that is not the schema is ContractDriftError`() = runBlocking {
        server.enqueue(ok("""{"data":{"nope":1}}"""))
        try {
            client().me()
            fail("expected ContractDriftError")
        } catch (e: ContractDriftError) {
            assertTrue(e.message!!.contains("/api/v1/me"))
        }
    }

    @Test fun `a stalled response becomes ApiNetworkError after the timeout`() {
        server.enqueue(MockResponse.Builder().code(200).body("""{"data":{},"request_id":"r"}""").bodyDelay(2, TimeUnit.SECONDS).build())
        val started = System.nanoTime()
        try {
            runBlocking { client(timeoutMs = 300).me() }
            fail("expected ApiNetworkError")
        } catch (e: ApiNetworkError) {
            assertTrue(e.message!!.startsWith("Timeout"))
        }
        assertTrue("took ${(System.nanoTime() - started) / 1_000_000} ms", System.nanoTime() - started < 1_000_000_000L)
    }

    @Test fun `no authorization header when there is no token`() = runBlocking {
        server.enqueue(ok("""{"data":{"signup_methods":["google"],"passkey_supported":false,"phone_code_digits":6},"request_id":"r"}"""))
        val cfg = client(token = null).authConfiguration()
        assertEquals(6, cfg.phone_code_digits)
        assertNull(server.takeRequest().headers["authorization"])
    }

    @Test fun `list calls return data and page`() = runBlocking {
        server.enqueue(ok("""{"data":[$notificationJson],"page":{"next_cursor":"c2","has_more":true,"as_of":"t"},"request_id":"r"}"""))
        val page = client().notifications("b1", ActingRole.trainer, InboxQuery(unreadOnly = true, limit = 20))
        assertEquals(1, page.data.size)
        assertEquals("c2", page.page!!.next_cursor)
        val req = server.takeRequest()
        assertEquals("true", req.url.queryParameter("unread_only"))
        assertEquals("20", req.url.queryParameter("limit"))
        assertEquals("trainer", req.headers["x-acting-role"])
        assertNull(req.headers["idempotency-key"])
    }

    @Test fun `a successful call decodes the data`() = runBlocking {
        server.enqueue(ok("""{"data":${MeFixtures.withAdmission("admitted")},"request_id":"r"}"""))
        val me: Me = client().me()
        assertEquals("a1", me.account_id)
    }

    @Test fun `signOut tolerates an empty body`() = runBlocking {
        server.enqueue(MockResponse.Builder().code(200).body("").build())
        client().signOut(SignoutBody(), Mutation("k".repeat(32)))
        assertEquals("{}", server.takeRequest().body!!.utf8())
    }
}
