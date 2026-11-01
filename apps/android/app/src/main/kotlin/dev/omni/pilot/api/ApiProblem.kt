package dev.omni.pilot.api

import dev.omni.pilot.api.model.FieldError

/** The server answered with an error. `code` is the stable machine code (an unknown one is still a string). */
class ApiProblem(
    val status: Int,
    val code: String,
    val retryAfterSeconds: Int? = null,
    val fieldErrors: List<FieldError> = emptyList(),
    val requestId: String? = null,
    val currentVersion: Int? = null,
) : Exception("HTTP $status $code")
