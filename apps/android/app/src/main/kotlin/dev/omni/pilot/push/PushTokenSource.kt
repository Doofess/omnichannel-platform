package dev.omni.pilot.push

import android.content.Context
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import kotlin.coroutines.resume
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.suspendCancellableCoroutine

/** Where the registrar gets the push registration token from; tests use a fake. */
interface PushTokenSource {
    /** The token now, or null when push is off or none could be had. */
    suspend fun current(): String?

    /** Every token the provider rotates to while the app runs; a late collector sees the latest one. */
    val updates: Flow<String>
}

/** FCM registration tokens: [current] asks Firebase, [updates] carries what the messaging service is told. */
class FcmTokenSource(private val context: Context) : PushTokenSource {
    override suspend fun current(): String? {
        // No Firebase app means push is off; FirebaseMessaging.getInstance() would throw.
        if (FirebaseApp.getApps(context).isEmpty()) return null
        return suspendCancellableCoroutine { cont ->
            FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
                cont.resume(if (task.isSuccessful) task.result else null)
            }
        }
    }

    override val updates: Flow<String> get() = rotated

    companion object {
        private val rotated = MutableSharedFlow<String>(replay = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)

        /** Called by the messaging service's onNewToken. */
        fun publish(token: String) {
            rotated.tryEmit(token)
        }
    }
}
