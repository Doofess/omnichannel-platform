package dev.omni.pilot.onboarding

import dev.omni.pilot.api.model.SessionTokens
import dev.omni.pilot.auth.AuthRepository
import dev.omni.pilot.gate.GateViewModel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async

/**
 * The end of every sign-in (the code screen now, the desk screen later): take the session the server minted, ask for
 * admission, and only then let the gate route, so the pending screen never flashes (plan ruling 6). The admission
 * answer is not needed here: a failure is ignored because the pending screen checks again. [target] is the branch a code
 * was asked for from the chooser; the gate opens it when it is usable.
 */
class SignInFinisher(
    private val auth: AuthRepository,
    private val checker: AdmissionChecker,
    private val gate: GateViewModel,
    private val scope: CoroutineScope,
) {
    /**
     * Runs in [scope] (the app's), so a caller that is cancelled (a rotation disposing the screen) does not stop the
     * sign-in half way: the session is imported and the admission check made exactly once.
     */
    suspend fun finish(session: SessionTokens, target: String? = null) {
        scope.async {
            gate.holdRouting {
                auth.adoptVerified(session)
                // A sign-in always asks for the branch when several are usable; a code asked for from the chooser names its branch.
                gate.freshSignIn(target)
                checker.checkQuietly()
            }
        }.await()
    }
}
