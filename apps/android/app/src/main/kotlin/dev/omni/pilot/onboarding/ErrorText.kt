package dev.omni.pilot.onboarding

import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.Strings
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
    e is RestException -> AUTH_FLOW_FAILED
    else -> K.COMMON_UNEXPECTED_ERROR
}

/** The text for a stored [errorRef]; a code this build has no copy for gives the generic message. */
fun resolveError(ref: String, ctx: StringContext): String =
    if ('.' in ref) Strings.t(ref, ctx) else Strings.errorMessage(ref, ctx) ?: Strings.t(K.COMMON_UNEXPECTED_ERROR, ctx)

/** Port of `useErrorText`: anything a screen caught, in the user's language and form of address. Never server text. */
fun errorText(e: Throwable, ctx: StringContext): String = resolveError(errorRef(e), ctx)
