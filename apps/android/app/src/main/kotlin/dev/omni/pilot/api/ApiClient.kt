package dev.omni.pilot.api

import dev.omni.pilot.api.model.OverlapConflict
import dev.omni.pilot.api.model.Page
import java.io.IOException
import java.io.InterruptedIOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response

data class Mutation(val idempotencyKey: String)

data class Paged<T>(val data: List<T>, val page: Page?)

private class Raw(val status: Int, val ok: Boolean, val text: String)

/**
 * The hand-written call layer over the generated models. Every non-GET call carries an idempotency key (the caller's
 * [Mutation] when it retries an action, a fresh one otherwise). Failures surface as [ApiProblem] (the server answered),
 * [ApiNetworkError] (no complete answer) or [ContractDriftError] (an answer that is not the schema).
 */
class ApiClient(
    baseUrl: String,
    private val client: OkHttpClient,
    private val tokens: suspend () -> String?,
    private val newKey: () -> String = ::newIdempotencyKey,
    private val onProblem: (ApiProblem) -> Unit = {},
    private val timeoutMs: Long = 30_000,
    /**
     * Read when a request starts and carried on the problem it gets back, so a late answer to a request of an earlier
     * session can be told from one of the current session ([ApiProblem.sessionStamp]).
     */
    private val sessionStamp: () -> Long = { ApiProblem.NO_STAMP },
    /** Where the blocking exchange runs; a test passes its own so an answer comes back on the thread the test drives. */
    private val io: CoroutineDispatcher = Dispatchers.IO,
) {
    private val base = baseUrl.trimEnd('/') + "/api/v1"
    private val jsonType = "application/json".toMediaType()

    suspend fun <T> one(
        method: String,
        path: String,
        serializer: KSerializer<T>,
        body: Any? = null,
        bodySerializer: KSerializer<*>? = null,
        role: ActingRole? = null,
        mutation: Mutation? = null,
        query: Map<String, String> = emptyMap(),
        bearer: Boolean = true,
    ): T {
        val route = "$method /api/v1$path"
        val raw = execute(method, path, route, body, bodySerializer, role, mutation, query, bearer)
        return decode(route) { OmniJson.json.decodeFromString(OkEnvelope.serializer(serializer), raw.text).data }
    }

    suspend fun <T> list(
        method: String,
        path: String,
        serializer: KSerializer<T>,
        body: Any? = null,
        bodySerializer: KSerializer<*>? = null,
        role: ActingRole? = null,
        mutation: Mutation? = null,
        query: Map<String, String> = emptyMap(),
        bearer: Boolean = true,
    ): Paged<T> {
        val route = "$method /api/v1$path"
        val raw = execute(method, path, route, body, bodySerializer, role, mutation, query, bearer)
        return decode(route) {
            val env = OmniJson.json.decodeFromString(ListEnvelope.serializer(serializer), raw.text)
            Paged(env.data, env.page)
        }
    }

    /** A call whose answer body is not used (sign-out): any 2xx is success, even with an empty or unexpected body. */
    suspend fun unit(
        method: String,
        path: String,
        body: Any? = null,
        bodySerializer: KSerializer<*>? = null,
        role: ActingRole? = null,
        mutation: Mutation? = null,
    ) {
        execute(method, path, "$method /api/v1$path", body, bodySerializer, role, mutation, emptyMap())
    }

    private inline fun <R> decode(route: String, block: () -> R): R =
        try {
            block()
        } catch (_: SerializationException) {
            throw ContractDriftError(route)
        } catch (_: IllegalArgumentException) {
            throw ContractDriftError(route)
        }

    private suspend fun execute(
        method: String,
        path: String,
        route: String,
        body: Any?,
        bodySerializer: KSerializer<*>?,
        role: ActingRole?,
        mutation: Mutation?,
        query: Map<String, String>,
        bearer: Boolean = true,
    ): Raw {
        val stamp = sessionStamp()
        val url = (base + path).toHttpUrl().newBuilder().apply { query.forEach { (k, v) -> addQueryParameter(k, v) } }.build()
        val builder = Request.Builder().url(url).header("accept", "application/json")
        if (bearer) tokens()?.let { builder.header("authorization", "Bearer $it") }
        role?.let { builder.header("x-acting-role", it.wire) }
        if (method != "GET") builder.header("idempotency-key", mutation?.idempotencyKey ?: newKey())
        if (body != null) {
            @Suppress("UNCHECKED_CAST")
            val text = OmniJson.json.encodeToString(bodySerializer as KSerializer<Any>, body)
            builder.method(method, text.toByteArray(Charsets.UTF_8).toRequestBody(jsonType))
        } else {
            builder.method(method, if (method == "GET") null else ByteArray(0).toRequestBody(null))
        }
        val call = client.newBuilder().callTimeout(timeoutMs, TimeUnit.MILLISECONDS).build().newCall(builder.build())
        val raw = withContext(io) { await(call, route) }
        if (!raw.ok) throw problemOf(raw, stamp)
        return raw
    }

    private suspend fun await(call: Call, route: String): Raw = suspendCancellableCoroutine { cont ->
        cont.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                // The cause is dropped on purpose: it must not carry request details.
                cont.resumeWithException(ApiNetworkError("${label(e)} on $route"))
            }

            override fun onResponse(call: Call, response: Response) {
                try {
                    // The call timeout also covers reading the body, so a stalled body ends here.
                    val text = response.use { it.body.string() }
                    cont.resume(Raw(response.code, response.isSuccessful, text))
                } catch (e: IOException) {
                    cont.resumeWithException(ApiNetworkError("${label(e)} on $route"))
                }
            }
        })
    }

    private fun label(e: IOException) = if (e is InterruptedIOException) "Timeout" else "Network failure"

    /** Entries that are not a conflict are dropped, as the TypeScript client does. */
    private fun conflictsOf(raw: JsonElement?): List<OverlapConflict> =
        (raw as? JsonArray).orEmpty().mapNotNull { item ->
            try {
                OmniJson.json.decodeFromJsonElement(OverlapConflict.serializer(), item)
            } catch (_: SerializationException) {
                null
            } catch (_: IllegalArgumentException) {
                null
            }
        }

    private fun assignedConsultantOf(raw: JsonElement?): AssignedConsultant? {
        if (raw !is JsonObject) return null
        return try {
            OmniJson.json.decodeFromJsonElement(ProblemConsultant.serializer(), raw).let { AssignedConsultant(it.staff_id, it.display_name) }
        } catch (_: SerializationException) {
            null
        } catch (_: IllegalArgumentException) {
            null
        }
    }

    private fun clientOf(raw: JsonElement?): ClientToMove? {
        if (raw !is JsonObject) return null
        return try {
            OmniJson.json.decodeFromJsonElement(ProblemClient.serializer(), raw).let { ClientToMove(it.member_id, it.name, it.workouts_left) }
        } catch (_: SerializationException) {
            null
        } catch (_: IllegalArgumentException) {
            null
        }
    }

    private fun problemOf(raw: Raw, stamp: Long): ApiProblem {
        val parsed = try {
            OmniJson.json.decodeFromString(Problem.serializer(), raw.text)
        } catch (_: Exception) {
            null
        }
        val problem = if (parsed != null) {
            ApiProblem(
                raw.status,
                parsed.code,
                parsed.retry_after_seconds,
                parsed.field_errors,
                parsed.request_id,
                parsed.current_version,
                conflicts = conflictsOf(parsed.conflicts),
                overlapConfirmation = parsed.overlap_confirmation,
                assignedConsultant = assignedConsultantOf(parsed.assigned_consultant),
                hasNextFreeStartsAt = parsed.details?.containsKey("next_free_starts_at") == true,
                nextFreeStartsAt = (parsed.details?.get("next_free_starts_at") as? JsonPrimitive)?.takeIf { it.isString }?.content,
                client = clientOf(parsed.client),
                sessionStamp = stamp,
            )
        } else {
            ApiProblem(raw.status, "TEMPORARILY_UNAVAILABLE", sessionStamp = stamp)
        }
        try {
            onProblem(problem)
        } catch (_: Exception) {
            // The caller still gets the problem itself.
        }
        return problem
    }
}
