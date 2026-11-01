package dev.omni.pilot.push

import android.app.Application
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import dev.omni.pilot.FirebaseValues

/**
 * Firebase is started here, by hand, from build-time values. The manifest removes Firebase's own initialisation
 * provider (it reads google-services.json, which this project does not use), so with no values there is no Firebase
 * app at all and nothing in the app calls FirebaseMessaging: push is simply off.
 */
object FirebaseInit {
    /** True when a Firebase app exists after the call. Never throws: a failure leaves push off. */
    fun initialise(app: Application, values: FirebaseValues?): Boolean {
        if (values == null) return false
        return try {
            if (FirebaseApp.getApps(app).isEmpty()) {
                val options = FirebaseOptions.Builder()
                    .setProjectId(values.projectId)
                    .setApplicationId(values.appId)
                    .setApiKey(values.apiKey)
                    .setGcmSenderId(values.senderId)
                    .build()
                FirebaseApp.initializeApp(app, options)
            }
            FirebaseApp.getApps(app).isNotEmpty()
        } catch (_: RuntimeException) {
            false
        }
    }
}
