package dev.omni.pilot

import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.LayoutDirection
import dev.omni.pilot.ui.theme.OmniTheme
import dev.omni.pilot.ui.theme.ThemePreference

class MainActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContent {
            OmniTheme(ThemePreference.system, LayoutDirection.Ltr) {
                Box(Modifier.fillMaxSize().testTag("root"))
            }
        }
    }
}
