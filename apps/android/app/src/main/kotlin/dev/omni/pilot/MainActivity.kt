package dev.omni.pilot

import android.content.Intent
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import dev.omni.pilot.inbox.NotificationTap
import dev.omni.pilot.shell.AppRoot

class MainActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        // A recreated activity gets its launch intent again; only a fresh start should handle the link.
        if (savedInstanceState == null) {
            handleAuthLink(intent)
            handleNotificationTap(intent)
        }
        setContent {
            AppRoot((application as PilotApp).graph.services)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleAuthLink(intent)
        handleNotificationTap(intent)
    }

    private fun handleNotificationTap(intent: Intent?) {
        NotificationTap.from(intent)?.let { (application as PilotApp).graph.onNotificationTap(it) }
    }

    private fun handleAuthLink(intent: Intent?) {
        val uri = intent?.takeIf { it.action == Intent.ACTION_VIEW }?.data ?: return
        (application as PilotApp).graph.authRepository.handleLink(uri)
    }
}
