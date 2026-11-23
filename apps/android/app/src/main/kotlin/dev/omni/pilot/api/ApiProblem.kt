package dev.omni.pilot.api

import dev.omni.pilot.api.model.FieldError
import dev.omni.pilot.api.model.OverlapConflict

/** CONSULTANT_CONFIRMATION_REQUIRED: the member's assigned consultant. Book again with the confirmation to go on. */
data class AssignedConsultant(val staffId: String, val displayName: String)

/** CLIENT_MOVE_CONFIRMATION_REQUIRED (D500): the live client of this branch whose number is about to go to the staff pool; [name] is the shown name in the actor's language. */
data class ClientToMove(val memberId: String, val name: String, val workoutsLeft: Int)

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
    /** SLOT_UNAVAILABLE on a tour: whether the answer carried `details.next_free_starts_at` (it may be null: no time is free that day). */
    val hasNextFreeStartsAt: Boolean = false,
    /** SLOT_UNAVAILABLE on a tour: the giver's first free 5-minute start that day (an ISO instant), or null. */
    val nextFreeStartsAt: String? = null,
    /** CLIENT_MOVE_CONFIRMATION_REQUIRED: the client the number belongs to; null when absent or malformed. */
    val client: ClientToMove? = null,
    /** The session stamp read when the request started ([ApiClient]'s `sessionStamp`), [NO_STAMP] when none was read. */
    val sessionStamp: Long = NO_STAMP,
) : Exception("HTTP $status $code") {
    companion object {
        const val NO_STAMP = -1L
    }
}
