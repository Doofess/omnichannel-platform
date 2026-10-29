package dev.omni.pilot.auth

import android.net.Uri
import java.net.URLDecoder

/**
 * An `omnipilot://reset-password` or `omnipilot://confirm` link from the auth email. Supabase puts the result in the
 * fragment (implicit flow: tokens, or `error`/`error_code`) or in the query (PKCE: `code`).
 */
data class RecoveryLink(
    val kind: Kind,
    val accessToken: String?,
    val refreshToken: String?,
    val code: String?,
    val error: String?,
) {
    enum class Kind { recovery, signup }

    // Tokens and the code are secrets: keep them out of logs.
    override fun toString(): String = "RecoveryLink(kind=$kind, error=$error)"

    companion object {
        const val SCHEME = "omnipilot"
        const val HOST_RESET = "reset-password"
        const val HOST_CONFIRM = "confirm"

        fun parse(uri: Uri): RecoveryLink? {
            if (uri.scheme != SCHEME) return null
            val kind = when (uri.host) {
                HOST_RESET -> Kind.recovery
                HOST_CONFIRM -> Kind.signup
                else -> return null
            }
            val params = HashMap<String, String>()
            try {
                for (raw in listOf(uri.encodedQuery, uri.encodedFragment)) {
                    if (raw.isNullOrEmpty()) continue
                    for (pair in raw.split('&')) {
                        if (pair.isEmpty()) continue
                        val eq = pair.indexOf('=')
                        val name = decode(if (eq < 0) pair else pair.substring(0, eq))
                        val value = if (eq < 0) "" else decode(pair.substring(eq + 1))
                        params.putIfAbsent(name, value)
                    }
                }
            } catch (_: IllegalArgumentException) {
                // A malformed percent escape: any app or page can send this link, so it is not a link rather than a crash.
                return null
            }
            return RecoveryLink(
                kind = kind,
                accessToken = params["access_token"]?.ifEmpty { null },
                refreshToken = params["refresh_token"]?.ifEmpty { null },
                code = params["code"]?.ifEmpty { null },
                error = (params["error_code"] ?: params["error"])?.ifEmpty { null },
            )
        }

        private fun decode(s: String) = URLDecoder.decode(s, "UTF-8")
    }
}
