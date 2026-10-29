package dev.omni.pilot.push

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import dev.omni.pilot.api.model.PermissionState
import dev.omni.pilot.shell.Prefs
import kotlinx.coroutines.flow.first

object NotificationPermission {
    /** Before Android 13 there is no runtime permission: notifications are allowed. */
    fun state(context: Context): PermissionState =
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            PermissionState.granted
        } else if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
            PermissionState.granted
        } else {
            PermissionState.denied
        }
}

/** Asks for the notification permission once, after the first Home; [onAnswered] runs with whatever the person chose. */
@Composable
fun RequestNotificationPermissionOnce(prefs: Prefs, onAnswered: () -> Unit) {
    val context = LocalContext.current
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        onAnswered()
    }
    LaunchedEffect(Unit) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return@LaunchedEffect
        if (NotificationPermission.state(context) == PermissionState.granted) return@LaunchedEffect
        if (prefs.notificationPermissionAsked.first()) return@LaunchedEffect
        prefs.markNotificationPermissionAsked()
        launcher.launch(Manifest.permission.POST_NOTIFICATIONS)
    }
}
