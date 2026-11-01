package dev.omni.pilot.auth

/** Problem codes after which the signed-in session is over and the app returns to sign-in. */
fun endsSession(code: String): Boolean = code == "UNAUTHENTICATED" || code == "SESSION_REVOKED"
