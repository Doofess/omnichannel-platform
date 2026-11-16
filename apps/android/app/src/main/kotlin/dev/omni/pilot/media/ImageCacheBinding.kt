package dev.omni.pilot.media

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.launch

/**
 * Erases the pictures, in memory and on disk, whenever [sessionEnded] turns true. A session the auth kit ends by itself
 * (a refused refresh, a revocation, 90 days unused) never runs the sign-out hooks, so without this its pictures would stay
 * on the device. Safe to run twice with the hook of a sign-out: erasing an empty cache does nothing.
 */
fun clearPicturesOnSessionEnd(sessionEnded: Flow<Boolean>, images: RemoteImages, scope: CoroutineScope) {
    scope.launch {
        sessionEnded.collect { ended -> if (ended) images.clear() }
    }
}
