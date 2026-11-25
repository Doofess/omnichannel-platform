package dev.omni.pilot.push

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiNetworkError
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.devices
import dev.omni.pilot.api.model.DeviceState
import dev.omni.pilot.api.model.DeviceTransport
import dev.omni.pilot.api.model.PermissionState
import dev.omni.pilot.api.model.Platform
import dev.omni.pilot.api.model.RegisterDeviceBody
import dev.omni.pilot.api.model.Transport
import dev.omni.pilot.api.registerDevice
import dev.omni.pilot.auth.AuthRepository
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.auth.SessionStatus
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

/**
 * Keeps this installation's push registration on the server current: once signed in, the token and the notification
 * permission state are sent whenever either differs from what was last registered. A token that rotates while signed
 * out is held and sent after sign-in. A failed registration never affects anything else in the app. Every new session
 * (a sign-out, or a new code proof inside a signed-in session) starts from nothing registered and a new idempotent call.
 */
class PushRegistrar(
    private val api: ApiClient,
    private val auth: AuthRepository,
    private val installationId: suspend () -> String,
    private val tokens: PushTokenSource,
    private val permission: () -> PermissionState,
    private val scope: CoroutineScope,
    private val backoffMs: List<Long> = listOf(5_000, 30_000, 120_000),
    private val newCall: () -> IdempotentCall = ::IdempotentCall,
) {
    private data class Registered(val token: String, val permission: PermissionState, val version: Int)

    private val lock = Any()
    private var registered: Registered? = null

    /** A token the server refused for good (bound elsewhere, or invalid); tried again only once the token changes. */
    private var refused: String? = null
    private var generation = 0

    // Replaced with every new session. A sync takes the one it starts with (under [lock], with its generation) and keeps it,
    // so an answer from the session before can neither reuse nor disturb the key of the next one.
    private var calls: IdempotentCall = newCall()

    private val token = MutableStateFlow<String?>(null)
    private val recheck = MutableStateFlow(0)

    init {
        require(backoffMs.isNotEmpty())
    }

    fun start() {
        scope.launch {
            val current = try {
                tokens.current()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            // A rotation that arrived while this was asking is newer.
            if (current != null) token.compareAndSet(null, current)
        }
        scope.launch { tokens.updates.collect { token.value = it } }
        scope.launch {
            combine(auth.session, token, recheck) { session, t, _ -> session to t }.collectLatest { (session, t) ->
                if (session is SessionStatus.NotAuthenticated) forget()
                if (session is SessionStatus.Authenticated && t != null) sync(t)
            }
        }
    }

    /** The notification permission answer changed: look again at what should be registered. */
    fun permissionChanged() {
        recheck.value++
    }

    /** Forgets the registration (the next account registers afresh, without an expected version); keeps the token. */
    fun onSignedOut() = forget()

    /**
     * A new session began (a code proof, even for the account already signed in, which leaves the auth status unchanged):
     * forgets the registration and registers the token again under a new key.
     */
    fun newSession() {
        forget()
        recheck.value++
    }

    private fun forget() = synchronized(lock) {
        registered = null
        refused = null
        generation++
        calls = newCall()
    }

    private suspend fun sync(token: String) {
        val perm = permission()
        val last: Registered?
        val gen: Int
        val call: IdempotentCall
        synchronized(lock) {
            if (refused == token) return
            last = registered
            gen = generation
            call = calls
        }
        if (last != null && last.token == token && last.permission == perm) return

        // `registered` only ever holds this session's registration, so its version is the account's own.
        var version = last?.version
        var attempt = 0
        var recovered = false // one version recovery (conflict or not found) per sync
        while (true) {
            try {
                val id = installationId()
                val body = RegisterDeviceBody(Platform.android, Transport.fcm, token, perm, version)
                val answer = call.run("$token:$perm:$version") { key -> api.registerDevice(id, body, Mutation(key)) }
                synchronized(lock) { if (generation == gen) registered = Registered(token, perm, answer.version) }
                return
            } catch (e: CancellationException) {
                throw e
            } catch (_: ApiNetworkError) {
                delay(backoff(attempt++))
            } catch (e: ApiProblem) {
                when {
                    e.code == "VERSION_CONFLICT" && !recovered -> {
                        recovered = true
                        // The answer names the version the server holds; the list is only for an answer that does not.
                        version = e.currentVersion ?: try {
                            val id = installationId()
                            // The list holds every row this account ever had, revoked and invalid ones and the Expo
                            // transport included, oldest first: only the live FCM row of this installation counts.
                            api.devices().firstOrNull {
                                it.installation_id == id && it.transport == DeviceTransport.FCM && it.state == DeviceState.ACTIVE
                            }?.version
                        } catch (c: CancellationException) {
                            throw c
                        } catch (_: Exception) {
                            return
                        }
                    }
                    // The server found no live row to hold the expected version (it was marked invalid or revoked, or
                    // never existed here): register afresh without one. The body differs, so the key does too.
                    e.code == "NOT_FOUND" && version != null && !recovered -> {
                        recovered = true
                        version = null
                    }
                    e.code == "DEVICE_BINDING_CONFLICT" || e.code == "PUSH_TOKEN_INVALID" -> {
                        synchronized(lock) { if (generation == gen) refused = token }
                        return
                    }
                    e.status >= 500 || e.status == 429 || e.code == "OPERATION_IN_PROGRESS" -> {
                        val wait = maxOf(backoff(attempt++), (e.retryAfterSeconds ?: 0) * 1_000L)
                        delay(wait)
                    }
                    else -> return
                }
            } catch (_: Exception) {
                // An answer that is not the contract: nothing more to do until something changes.
                return
            }
        }
    }

    private fun backoff(attempt: Int): Long = backoffMs.getOrElse(attempt) { backoffMs.last() }
}
