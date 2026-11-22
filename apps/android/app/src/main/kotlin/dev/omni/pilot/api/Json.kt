package dev.omni.pilot.api

import dev.omni.pilot.api.model.FieldError
import dev.omni.pilot.api.model.Page
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/** The one JSON configuration for every request and response: lenient about additions, strict about required fields. */
object OmniJson {
    val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
        coerceInputValues = true
        encodeDefaults = false
    }
}

@Serializable
data class OkEnvelope<T>(val data: T, val operation_id: String? = null, val request_id: String? = null)

@Serializable
data class ListEnvelope<T>(val data: List<T>, val page: Page? = null, val request_id: String? = null)

/** The error body of a failed call. Hand-maintained: the OpenAPI Problem schema has open extension members. */
@Serializable
data class Problem(
    val code: String,
    val message: String? = null,
    val retry_after_seconds: Int? = null,
    val field_errors: List<FieldError> = emptyList(),
    val request_id: String? = null,
    val current_version: Int? = null,
    /** MEMBER_OVERLAP_CONFIRMATION_REQUIRED; read leniently by the call layer, which drops a malformed entry. */
    val conflicts: JsonElement? = null,
    val overlap_confirmation: String? = null,
    /** CONSULTANT_CONFIRMATION_REQUIRED. */
    val assigned_consultant: JsonElement? = null,
    /** SLOT_UNAVAILABLE on a tour: `next_free_starts_at` (a string, or null when no time is free that day). */
    val details: JsonObject? = null,
    /** CLIENT_MOVE_CONFIRMATION_REQUIRED; read leniently by the call layer. */
    val client: JsonElement? = null,
)

@Serializable
internal data class ProblemConsultant(val staff_id: String, val display_name: String)

@Serializable
internal data class ProblemClient(val member_id: String, val name: String, val workouts_left: Int)
