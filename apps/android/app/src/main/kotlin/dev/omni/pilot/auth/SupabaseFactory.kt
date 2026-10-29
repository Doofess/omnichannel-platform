package dev.omni.pilot.auth

import dev.omni.pilot.BuildInfo
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.Auth
import io.github.jan.supabase.auth.FlowType
import io.github.jan.supabase.auth.SessionManager
import io.github.jan.supabase.createSupabaseClient
import io.ktor.client.engine.okhttp.OkHttp

/** The Supabase client the app uses for auth only; data calls go through the API host. */
fun createSupabase(info: BuildInfo, sessionManager: SessionManager): SupabaseClient =
    createSupabaseClient(info.supabaseUrl, info.supabasePublishableKey) {
        install(Auth) {
            this.sessionManager = sessionManager
            flowType = FlowType.PKCE
            scheme = RecoveryLink.SCHEME
            host = RecoveryLink.HOST_RESET
            alwaysAutoRefresh = true
            autoLoadFromStorage = true
        }
        httpEngine = OkHttp.create()
    }
