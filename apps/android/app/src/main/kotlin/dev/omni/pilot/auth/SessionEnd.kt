package dev.omni.pilot.auth

/** Problem codes after which the signed-in session is over and the app returns to sign-in. */
fun endsSession(code: String): Boolean = code == "UNAUTHENTICATED" || code == "SESSION_REVOKED" || code == "STAFF_ACCESS_OFF"

/** Why the session ended, for the sign-in notice: [AccessOff] when the person's access to the branch was turned off (D499). */
enum class SessionEndReason { Revoked, AccessOff }

/** The reason a problem code ends the session with. */
fun endReasonOf(code: String): SessionEndReason = if (code == "STAFF_ACCESS_OFF") SessionEndReason.AccessOff else SessionEndReason.Revoked
