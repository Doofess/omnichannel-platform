package dev.omni.pilot

data class FirebaseValues(
    val apiKey: String,
    val appId: String,
    val projectId: String,
    val senderId: String,
)

object BuildInfo {
    val apiUrl: String = BuildConfig.API_URL
    val supabaseUrl: String = BuildConfig.SUPABASE_URL
    val supabasePublishableKey: String = BuildConfig.SUPABASE_PUBLISHABLE_KEY
    val pilotBranchId: String = BuildConfig.PILOT_BRANCH_ID
    val googleWebClientId: String = BuildConfig.GOOGLE_WEB_CLIENT_ID
    val firebase: FirebaseValues? = run {
        val v = listOf(
            BuildConfig.FIREBASE_API_KEY, BuildConfig.FIREBASE_APP_ID,
            BuildConfig.FIREBASE_PROJECT_ID, BuildConfig.FIREBASE_SENDER_ID,
        )
        if (v.any { it.isEmpty() }) null else FirebaseValues(v[0], v[1], v[2], v[3])
    }
    val debug: Boolean = BuildConfig.DEBUG
}
