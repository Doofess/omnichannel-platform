package dev.omni.pilot.push

import dev.omni.pilot.api.model.PermissionState
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.Recorded
import dev.omni.pilot.testing.TestEnv
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

private class FakeTokens(var current: String?) : PushTokenSource {
    private val flow = MutableSharedFlow<String>(replay = 1, extraBufferCapacity = 8)
    override suspend fun current(): String? = current
    override val updates: Flow<String> = flow
    fun publish(token: String) {
        current = token
        flow.tryEmit(token)
    }
}

private const val INSTALLATION = "11111111-2222-4333-8444-555555555555"
private const val PUT = "/me/devices/$INSTALLATION/push-token"

private fun Recorded.json(): JsonObject = Json.parseToJsonElement(body).jsonObject
private fun Recorded.token() = json()["token"]!!.jsonPrimitive.content
private fun Recorded.expectedVersion() = json()["expected_version"]?.jsonPrimitive?.content
private fun registered(version: Int) = Answer.ok("""{"device_id":"d1","state":"active","version":$version}""")

@RunWith(RobolectricTestRunner::class)
class PushRegistrarTest {
    private var env: TestEnv? = null
    private var permission = PermissionState.granted

    @After fun tearDown() {
        env?.close()
    }

    private fun setUp(
        initial: SessionStatus,
        token: String? = "tok-1",
        backoff: List<Long> = listOf(10, 20, 30),
        program: (TestEnv) -> Unit,
    ): Pair<PushRegistrar, FakeTokens> {
        val e = TestEnv(initial).also { env = it }
        program(e)
        val tokens = FakeTokens(token)
        val r = PushRegistrar(e.fake.api, e.auth, { INSTALLATION }, tokens, { permission }, e.scope, backoff)
        e.auth.addOnSignedOut { r.onSignedOut() }
        r.start()
        return r to tokens
    }

    private fun puts() = env!!.fake.requestsTo("PUT", PUT)

    private fun await(what: String, cond: () -> Boolean) {
        val end = System.currentTimeMillis() + 5_000
        while (!cond()) {
            if (System.currentTimeMillis() > end) throw AssertionError("timed out waiting for: $what")
            Thread.sleep(10)
        }
    }

    /** Lets anything that is going to happen happen; used before asserting that nothing was sent. */
    private fun settle() = Thread.sleep(250)

    @Test fun `registers once signed in with transport fcm, platform android and the permission state`() {
        permission = PermissionState.denied
        val e = TestEnv().also { env = it }
        e.fake.on("PUT", PUT, registered(1))
        val tokens = FakeTokens("tok-1")
        PushRegistrar(e.fake.api, e.auth, { INSTALLATION }, tokens, { permission }, e.scope, listOf(10)).start()
        await("one PUT") { puts().size == 1 }
        settle()
        assertEquals(1, puts().size)
        val body = puts()[0].json()
        assertEquals("android", body["platform"]!!.jsonPrimitive.content)
        assertEquals("fcm", body["transport"]!!.jsonPrimitive.content)
        assertEquals("tok-1", body["token"]!!.jsonPrimitive.content)
        assertEquals("denied", body["permission_state"]!!.jsonPrimitive.content)
        assertNull(puts()[0].expectedVersion())
    }

    @Test fun `a token that rotates while signed out is registered after sign-in`() {
        val (_, tokens) = setUp(SessionStatus.NotAuthenticated, token = null) { it.fake.on("PUT", PUT, registered(1)) }
        tokens.publish("tok-rotated")
        settle()
        assertTrue(puts().isEmpty())
        env!!.gateway.status.value = SessionStatus.Authenticated("u1")
        await("one PUT") { puts().size == 1 }
        settle()
        assertEquals(1, puts().size)
        assertEquals("tok-rotated", puts()[0].token())
    }

    @Test fun `re-registering the same account sends expected_version from the previous answer`() {
        val (registrar, _) = setUp(SessionStatus.Authenticated("u1")) { it.fake.on("PUT", PUT, registered(4), registered(5)) }
        await("first PUT") { puts().size == 1 }
        assertNull(puts()[0].expectedVersion())
        permission = PermissionState.denied
        registrar.permissionChanged()
        await("second PUT") { puts().size == 2 }
        assertEquals("4", puts()[1].expectedVersion())
    }

    @Test fun `a changed permission state re-registers`() {
        val (registrar, _) = setUp(SessionStatus.Authenticated("u1")) { it.fake.on("PUT", PUT, registered(1), registered(2)) }
        await("first PUT") { puts().size == 1 }
        registrar.permissionChanged()
        settle()
        assertEquals("an unchanged state sends nothing", 1, puts().size)
        permission = PermissionState.denied
        registrar.permissionChanged()
        await("second PUT") { puts().size == 2 }
        assertEquals("denied", puts()[1].json()["permission_state"]!!.jsonPrimitive.content)
    }

    @Test fun `VERSION_CONFLICT reads the devices and retries once with the current version`() {
        val e = TestEnv(SessionStatus.Authenticated("u1")).also { env = it }
        e.fake.on("PUT", PUT, Answer.problem(409, "VERSION_CONFLICT"), registered(8))
        e.fake.on(
            "GET", "/me/devices",
            Answer.Reply(
                200,
                """{"data":[{"id":"d1","installation_id":"$INSTALLATION","platform":"android","transport":"fcm","permission_state":"granted",""" +
                    """"state":"active","last_seen_at":null,"created_at":"2026-10-29T10:00:00Z","revoked_at":null,"version":7}],""" +
                    """"page":{"next_cursor":null,"has_more":false,"as_of":"2026-10-29T10:00:00Z"},"request_id":"r"}""",
            ),
        )
        PushRegistrar(e.fake.api, e.auth, { INSTALLATION }, FakeTokens("tok-1"), { permission }, e.scope, listOf(10)).start()
        await("retry") { puts().size == 2 }
        settle()
        assertEquals(2, puts().size)
        assertEquals(1, e.fake.requestsTo("GET", "/me/devices").size)
        assertEquals("7", puts()[1].expectedVersion())
    }

    private fun deviceRow(id: String, transport: String, state: String, version: Int) =
        """{"id":"$id","installation_id":"$INSTALLATION","platform":"android","transport":"$transport","permission_state":"granted",""" +
            """"state":"$state","last_seen_at":null,"created_at":"2026-10-29T10:00:00Z","revoked_at":null,"version":$version}"""

    private fun devicesAnswer(vararg rows: String) = Answer.Reply(
        200,
        """{"data":[${rows.joinToString(",")}],"page":{"next_cursor":null,"has_more":false,"as_of":"2026-10-29T10:00:00Z"},"request_id":"r"}""",
    )

    @Test fun `a row the server marked invalid is registered again without a version`() {
        val (registrar, _) = setUp(SessionStatus.Authenticated("u1")) {
            it.fake.on("PUT", PUT, registered(4), Answer.problem(404, "NOT_FOUND"), registered(1), registered(2))
        }
        await("first PUT") { puts().size == 1 }
        permission = PermissionState.denied
        registrar.permissionChanged()
        await("the retry") { puts().size == 3 }
        settle()
        assertEquals("one retry, no loop", 3, puts().size)
        assertEquals("4", puts()[1].expectedVersion())
        assertNull(puts()[2].expectedVersion())
        assertNotEquals(
            "a different body needs a fresh idempotency key",
            puts()[1].headers["idempotency-key"],
            puts()[2].headers["idempotency-key"],
        )
        // The new registration was stored: the next change sends its version.
        permission = PermissionState.granted
        registrar.permissionChanged()
        await("fourth PUT") { puts().size == 4 }
        assertEquals("1", puts()[3].expectedVersion())
    }

    @Test fun `NOT_FOUND on a PUT with no version does not loop`() {
        setUp(SessionStatus.Authenticated("u1")) { it.fake.on("PUT", PUT, Answer.problem(404, "NOT_FOUND")) }
        await("first PUT") { puts().size == 1 }
        settle()
        assertEquals(1, puts().size)
    }

    @Test fun `a conflict ignores revoked rows from an earlier sign-in`() {
        val e = TestEnv(SessionStatus.Authenticated("u1")).also { env = it }
        e.fake.on("PUT", PUT, Answer.problem(409, "VERSION_CONFLICT"), registered(5))
        e.fake.on(
            "GET", "/me/devices",
            devicesAnswer(
                deviceRow("d0", "fcm", "revoked", 1),
                deviceRow("d00", "expo", "active", 2),
                deviceRow("d000", "fcm", "invalid", 3),
                deviceRow("d1", "fcm", "active", 4),
            ),
        )
        PushRegistrar(e.fake.api, e.auth, { INSTALLATION }, FakeTokens("tok-1"), { permission }, e.scope, listOf(10)).start()
        await("retry") { puts().size == 2 }
        settle()
        assertEquals(2, puts().size)
        assertEquals("4", puts()[1].expectedVersion())
    }

    @Test fun `a conflict that carries the current version retries with it and reads no list`() {
        val e = TestEnv(SessionStatus.Authenticated("u1")).also { env = it }
        e.fake.on("PUT", PUT, Answer.problem(409, "VERSION_CONFLICT", """"current_version":9"""), registered(10))
        PushRegistrar(e.fake.api, e.auth, { INSTALLATION }, FakeTokens("tok-1"), { permission }, e.scope, listOf(10)).start()
        await("retry") { puts().size == 2 }
        settle()
        assertEquals("9", puts()[1].expectedVersion())
        assertTrue(e.fake.requestsTo("GET", "/me/devices").isEmpty())
    }

    @Test fun `DEVICE_BINDING_CONFLICT stops until the token changes`() {
        val (registrar, tokens) = setUp(SessionStatus.Authenticated("u1")) {
            it.fake.on("PUT", PUT, Answer.problem(409, "DEVICE_BINDING_CONFLICT"), registered(1))
        }
        await("first PUT") { puts().size == 1 }
        permission = PermissionState.denied
        registrar.permissionChanged()
        settle()
        assertEquals("the same token is not tried again", 1, puts().size)
        tokens.publish("tok-2")
        await("PUT for the new token") { puts().size == 2 }
        assertEquals("tok-2", puts()[1].token())
    }

    @Test fun `a network error retries with the same idempotency key`() {
        val e = TestEnv(SessionStatus.Authenticated("u1")).also { env = it }
        e.fake.on("PUT", PUT, Answer.NetworkFailure, Answer.NetworkFailure, registered(1))
        PushRegistrar(e.fake.api, e.auth, { INSTALLATION }, FakeTokens("tok-1"), { permission }, e.scope, listOf(10, 10)).start()
        await("three PUTs") { puts().size == 3 }
        val keys = puts().map { it.headers["idempotency-key"] }
        assertTrue(keys[0]!!.isNotEmpty())
        assertEquals(1, keys.toSet().size)
        settle()
        assertEquals("a success ends the retries", 3, puts().size)
    }

    @Test fun `a new session of the same account registers again under a new idempotency key`() {
        // The first answer was lost, so its key would be reused for the same body: a new session must not reuse it.
        val (registrar, _) = setUp(SessionStatus.Authenticated("u1"), backoff = listOf(60_000)) {
            it.fake.on("PUT", PUT, Answer.NetworkFailure, registered(1))
        }
        await("first PUT") { puts().size == 1 }
        registrar.newSession()
        await("second PUT") { puts().size == 2 }
        settle()
        assertEquals(2, puts().size)
        assertEquals(SessionStatus.Authenticated("u1"), env!!.auth.session.value)
        assertNotEquals(puts()[0].headers["idempotency-key"], puts()[1].headers["idempotency-key"])
        assertNull(puts()[1].expectedVersion())
    }

    @Test fun `an answer to a registration of the session before does not mark the new session registered`() {
        val release = java.util.concurrent.CountDownLatch(1)
        val first = java.util.concurrent.atomic.AtomicBoolean(true)
        val (registrar, _) = setUp(SessionStatus.Authenticated("u1")) {
            it.fake.on("PUT", PUT) { _ ->
                if (first.getAndSet(false)) {
                    release.await(5, java.util.concurrent.TimeUnit.SECONDS)
                    registered(7)
                } else {
                    registered(2)
                }
            }
        }
        await("first PUT in flight") { puts().size == 1 }
        registrar.newSession()
        await("second PUT") { puts().size == 2 }
        release.countDown()
        settle()
        // The new session's own answer (version 2) is what the next change sends, not the old session's 7.
        permission = PermissionState.denied
        registrar.permissionChanged()
        await("third PUT") { puts().size == 3 }
        assertEquals("2", puts()[2].expectedVersion())
        assertNotEquals(puts()[0].headers["idempotency-key"], puts()[1].headers["idempotency-key"])
    }

    @Test fun `a sign-out resets the idempotent call - a key whose answer was lost is not reused after it`() {
        setUp(SessionStatus.Authenticated("u1"), backoff = listOf(60_000)) {
            it.fake.on("PUT", PUT, Answer.NetworkFailure, registered(1))
            it.fake.on("POST", "/auth/signout", Answer.ok("""{"signed_out":true}"""))
        }
        await("first PUT") { puts().size == 1 }
        runBlocking { env!!.auth.signOut() }
        settle()
        assertEquals(1, puts().size)
        env!!.gateway.status.value = SessionStatus.Authenticated("u1")
        await("second PUT") { puts().size == 2 }
        assertNotEquals(puts()[0].headers["idempotency-key"], puts()[1].headers["idempotency-key"])
    }

    @Test fun `sign-out forgets the registration so the next sign-in registers again without expected_version`() {
        setUp(SessionStatus.Authenticated("u1")) {
            it.fake.on("PUT", PUT, registered(3), registered(1))
            it.fake.on("POST", "/auth/signout", Answer.ok("""{"signed_out":true}"""))
        }
        await("first PUT") { puts().size == 1 }
        runBlocking { env!!.auth.signOut() }
        settle()
        assertFalse(puts().size > 1)
        env!!.gateway.status.value = SessionStatus.Authenticated("u2")
        await("second PUT") { puts().size == 2 }
        assertNull(puts()[1].expectedVersion())
        assertEquals("tok-1", puts()[1].token())
    }
}
