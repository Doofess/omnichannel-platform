package dev.omni.pilot.onboarding

import dev.omni.pilot.auth.RememberedAccountStore
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.launch

/**
 * Forgets the remembered account (L19, D455) whenever [sessionEnded] turns true: a session the server ends (a manager's
 * revoke, 90 days unused; the phone cannot tell them apart) must not leave the person's name, number and photo on the
 * sign-in screen of a phone that may be lost. The person's own sign-out does not raise the flag, so it keeps the card.
 * A store failure is swallowed: the watch goes on for the next end.
 */
fun forgetRememberedOnSessionEnd(sessionEnded: Flow<Boolean>, store: RememberedAccountStore, scope: CoroutineScope) {
    scope.launch {
        sessionEnded.collect { ended ->
            if (!ended) return@collect
            try {
                store.forget()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // The card stays this time; the next end tries again.
            }
        }
    }
}
