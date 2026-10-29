package dev.omni.pilot

import android.app.Application
import dev.omni.pilot.push.FirebaseInit
import dev.omni.pilot.push.Notifier

class PilotApp : Application() {
    lateinit var graph: AppGraph
        private set

    override fun onCreate() {
        super.onCreate()
        val firebase = FirebaseInit.initialise(this, BuildInfo.firebase)
        graph = AppGraph(this, pushEnabled = firebase)
        Notifier(this).ensureChannel()
        graph.startPush()
    }
}
