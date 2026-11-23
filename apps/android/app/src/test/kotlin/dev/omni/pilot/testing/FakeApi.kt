package dev.omni.pilot.testing

import android.os.Looper
import androidx.compose.runtime.MonotonicFrameClock
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Runnable
import kotlinx.coroutines.launch
import okhttp3.Headers
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer

/** One request the fake saw; [path] is relative to `/api/v1`. */
data class Recorded(val method: String, val path: String, val headers: Headers, val body: String, val query: String = "") {
    val route: String get() = "$method $path"
}

/** What the fake answers for a route. */
sealed interface Answer {
    data class Reply(val status: Int, val body: String) : Answer

    /** The request does not complete: the call layer reports an ApiNetworkError. */
    data object NetworkFailure : Answer

    companion object {
        /** A 200 with the `{data, request_id}` envelope around [data] (JSON text). */
        fun ok(data: String) = Reply(200, """{"data":$data,"request_id":"r"}""")

        fun problem(status: Int, code: String, extra: String = "") =
            Reply(status, """{"code":"$code"${if (extra.isEmpty()) "" else ",$extra"},"request_id":"r"}""")
    }
}

/** A held route: [reached] opens when a request is in, [release] lets its answer out (it is never left blocked for ever). */
class Hold {
    private val reached = CountDownLatch(1)
    private val release = CountDownLatch(1)

    val isReached: Boolean get() = reached.count == 0L

    fun release() = release.countDown()

    internal fun arrive() {
        reached.countDown()
        release.await(30, TimeUnit.SECONDS)
    }
}

/**
 * Where [FakeApi] runs a call. A coroutine started from a composition (its context holds the frame clock) gets its answer
 * back on the main thread, as the app's own main dispatcher gives it. Without that, the Compose test environment's
 * unconfined dispatcher resumes the screen's collector on whichever thread finished the call, so a view model's state
 * (and the snapshot state `collectAsState` writes from it) changes off the main thread while the test thread composes
 * and measures, and Compose fails at random (IndexOutOfBoundsException in a lazy list, NullPointerException in
 * `RecomposeScopeImpl.invalidateForResult`, a condition that never holds). Any other caller runs on [Dispatchers.IO] as
 * the app does.
 */
private object CallDispatcher : CoroutineDispatcher() {
    private val scope = CoroutineScope(Dispatchers.Unconfined)

    override fun isDispatchNeeded(context: CoroutineContext): Boolean =
        if (context[MonotonicFrameClock] != null) Looper.myLooper() != Looper.getMainLooper() else Dispatchers.IO.isDispatchNeeded(context)

    override fun dispatch(context: CoroutineContext, block: Runnable) {
        val clock = context[MonotonicFrameClock]
        if (clock == null) Dispatchers.IO.dispatch(context, block) else scope.launch { clock.withFrameNanos { block.run() } }
    }
}

/**
 * A programmable stand-in for the server: an [ApiClient] whose OkHttp client answers from per-route queues, so the
 * real call layer (headers, bodies, idempotency keys, problem decoding) is exercised without a socket. Answers are
 * used in order and the last one repeats; a route with a handler computes its answer from the request. An
 * unprogrammed route answers 404 NOT_FOUND, so a stray call shows up as a failing assertion rather than a hang.
 */
class FakeApi {
    private val lock = Any()
    private val recorded = mutableListOf<Recorded>()
    private val queues = mutableMapOf<String, ArrayDeque<Answer>>()
    private val handlers = mutableMapOf<String, (Recorded) -> Answer>()
    private val holds = mutableMapOf<String, Hold>()
    private val holdsOnce = mutableSetOf<String>()

    /** Set by a test that wants the session-ending hook of the real app wiring. */
    @Volatile var onProblem: (ApiProblem) -> Unit = {}

    /** Set by a test that wants a problem stamped with the repository's session stamp. */
    @Volatile var sessionStamp: () -> Long = { ApiProblem.NO_STAMP }

    val requests: List<Recorded> get() = synchronized(lock) { recorded.toList() }

    /** The recorded routes, `"GET /me"`, in order. */
    val routes: List<String> get() = requests.map { it.route }

    fun on(method: String, path: String, vararg answers: Answer) {
        synchronized(lock) { queues[key(method, path)] = ArrayDeque(answers.toList()) }
    }

    fun on(method: String, path: String, handler: (Recorded) -> Answer) {
        synchronized(lock) { handlers[key(method, path)] = handler }
    }

    /**
     * The next request to the route is recorded, then waits (outside the lock) until the returned [Hold] is released.
     * Until then a later request to the route waits on it too, unless [once]: then only the first one is held.
     */
    fun hold(method: String, path: String, once: Boolean = false): Hold = Hold().also {
        synchronized(lock) {
            holds[key(method, path)] = it
            if (once) holdsOnce += key(method, path) else holdsOnce -= key(method, path)
        }
    }

    fun requestsTo(method: String, path: String): List<Recorded> = requests.filter { it.method == method && it.path == path }

    private fun key(method: String, path: String) = "$method $path"

    private fun answerFor(request: Recorded): Answer = synchronized(lock) {
        recorded += request
        handlers[request.route]?.let { return@synchronized it(request) }
        val queue = queues[request.route]
        when {
            queue == null || queue.isEmpty() -> Answer.problem(404, "NOT_FOUND")
            queue.size == 1 -> queue.first()
            else -> queue.removeFirst()
        }
    }

    private val interceptor = Interceptor { chain ->
        val req = chain.request()
        val body = req.body?.let { b -> Buffer().also { b.writeTo(it) }.readUtf8() }.orEmpty()
        val path = req.url.encodedPath.removePrefix("/api/v1")
        val answered = answerFor(Recorded(req.method, path, req.headers, body, req.url.encodedQuery.orEmpty()))
        val route = "${req.method} $path"
        synchronized(lock) { if (holdsOnce.remove(route)) holds.remove(route) else holds[route] }?.arrive()
        when (val answer = answered) {
            Answer.NetworkFailure -> throw IOException("simulated network failure")
            is Answer.Reply -> Response.Builder()
                .request(req)
                .protocol(Protocol.HTTP_1_1)
                .code(answer.status)
                .message("fake")
                .body(answer.body.toResponseBody("application/json".toMediaType()))
                .build()
        }
    }

    val api: ApiClient = ApiClient(
        baseUrl = "http://fake.test",
        client = OkHttpClient.Builder().addInterceptor(interceptor).build(),
        tokens = { "jwt-1" },
        onProblem = { onProblem(it) },
        sessionStamp = { sessionStamp() },
        io = CallDispatcher,
    )
}
