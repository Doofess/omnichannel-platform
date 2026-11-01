package dev.omni.pilot.onboarding

import androidx.credentials.exceptions.GetCredentialException
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.Strings
import io.github.jan.supabase.auth.exception.AuthRestException
import io.github.jan.supabase.exceptions.RestException
import java.io.IOException

private const val AUTH_FLOW_FAILED = "AUTH_FLOW_FAILED"

/**
 * What a view model keeps of a failure, so the text follows the language at the time it is shown: an API error code
 * (`RATE_LIMITED`) or a catalog key (`common.networkError`; keys always contain a dot, codes never do).
 */
fun errorRef(e: Throwable): String = when {
    e is ApiProblem -> e.code
    // ApiNetworkError is an IOException too; so are the Supabase and Ktor transport failures.
    e is IOException -> K.COMMON_NETWORK_ERROR
    e is RestException || e is GetCredentialException -> AUTH_FLOW_FAILED
    else -> K.COMMON_UNEXPECTED_ERROR
}

/** The text for a stored [errorRef]; a code this build has no copy for gives the generic message. */
fun resolveError(ref: String, ctx: StringContext): String =
    if ('.' in ref) Strings.t(ref, ctx) else Strings.errorMessage(ref, ctx) ?: Strings.t(K.COMMON_UNEXPECTED_ERROR, ctx)

/** Port of `useErrorText`: anything a screen caught, in the user's language and form of address. Never server text. */
fun errorText(e: Throwable, ctx: StringContext): String = resolveError(errorRef(e), ctx)

enum class AuthFailure { WrongCredentials, EmailNotConfirmed, Network, Other }

fun authFailureForCode(code: String?): AuthFailure = when (code) {
    "invalid_credentials" -> AuthFailure.WrongCredentials
    "email_not_confirmed" -> AuthFailure.EmailNotConfirmed
    else -> AuthFailure.Other
}

/** What a failed Supabase call means for the sign-in screen. */
fun authFailureOf(e: Throwable): AuthFailure = when {
    e is AuthRestException -> authFailureForCode(e.errorCode?.value ?: e.error)
    e is IOException -> AuthFailure.Network
    else -> AuthFailure.Other
}

/** The stored error for a failed sign-in or sign-up. */
fun signInErrorRef(e: Throwable): String = when (authFailureOf(e)) {
    AuthFailure.WrongCredentials -> K.SIGN_IN_WRONG_CREDENTIALS
    AuthFailure.EmailNotConfirmed -> K.SIGN_IN_EMAIL_NOT_CONFIRMED
    AuthFailure.Network -> K.COMMON_NETWORK_ERROR
    AuthFailure.Other -> AUTH_FLOW_FAILED
}
