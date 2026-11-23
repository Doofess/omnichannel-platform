package dev.omni.pilot.auth

/** Problem codes after which the signed-in session is over and the app returns to sign-in. */
fun endsSession(code: String): Boolean = code == "UNAUTHENTICATED" || code == "SESSION_REVOKED" || code == "STAFF_ACCESS_OFF" || code == "MEMBER_NOW_STAFF"

/**
 * `BRANCH_SIGNED_OUT` (S03): a manager signed the person out of this branch while they still have another. It is the
 * person's own sign-out, not an end the server makes: the remembered card stays and the way back is a fresh WhatsApp code.
 */
fun signsPersonOut(code: String): Boolean = code == "BRANCH_SIGNED_OUT"

/**
 * Why the session ended, for the sign-in notice: [AccessOff] when the person's access to the branch was turned off (D499),
 * [NowStaff] when their number moved to the branch's staff pool and the client card went away (D500).
 */
enum class SessionEndReason { Revoked, AccessOff, NowStaff }

/** The reason a problem code ends the session with. */
fun endReasonOf(code: String): SessionEndReason = when (code) {
    "STAFF_ACCESS_OFF" -> SessionEndReason.AccessOff
    "MEMBER_NOW_STAFF" -> SessionEndReason.NowStaff
    else -> SessionEndReason.Revoked
}
