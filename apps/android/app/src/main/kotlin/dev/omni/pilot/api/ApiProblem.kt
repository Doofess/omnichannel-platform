package dev.omni.pilot.api

import dev.omni.pilot.api.model.FieldError
import dev.omni.pilot.api.model.OverlapConflict

/** CONSULTANT_CONFIRMATION_REQUIRED: the member's assigned consultant. Book again with the confirmation to go on. */
data class AssignedConsultant(val staffId: String, val displayName: String)

/** The server answered with an error. `code` is the stable machine code (an unknown one is still a string). */
class ApiProblem(
    val status: Int,
    val code: String,
    val retryAfterSeconds: Int? = null,
    val fieldErrors: List<FieldError> = emptyList(),
    val requestId: String? = null,
    val currentVersion: Int? = null,
    /** MEMBER_OVERLAP_CONFIRMATION_REQUIRED: the clashing appointments the staff actor may see. */
    val conflicts: List<OverlapConflict> = emptyList(),
    /** MEMBER_OVERLAP_CONFIRMATION_REQUIRED: send back as `overlap_confirmation` to book anyway. */
    val overlapConfirmation: String? = null,
    val assignedConsultant: AssignedConsultant? = null,
) : Exception("HTTP $status $code")
