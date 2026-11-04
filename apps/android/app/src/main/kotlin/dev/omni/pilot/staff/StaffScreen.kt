package dev.omni.pilot.staff

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.Screen
import kotlinx.coroutines.CoroutineScope

/**
 * The Staff section (plan 36, D332-D334), opened from the Home card. [allowed] is whether the acting role still holds
 * `staff.admin`; when it turns false (the acting role changed) the screen shows nothing and runs [onLost] once (a pop that works in any lifecycle state; [onBack] is the user's Back button), so it pops
 * itself. [scope] is the app scope, for the windows' writes.
 * Tags: `staff`, `staff-back`, and the list's own.
 */
@Composable
fun StaffScreen(model: StaffListModel, scope: CoroutineScope, allowed: Boolean, onBack: () -> Unit, onLost: () -> Unit, modifier: Modifier = Modifier) {
    LaunchedEffect(allowed) { if (!allowed) onLost() }
    if (!allowed) return
    Screen(title = str(K.STAFF_TITLE), modifier = modifier.testTag("staff")) {
        OmniButton(str(K.COMMON_BACK), onClick = onBack, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("staff-back-screen"))
        StaffList(model, scope)
    }
}
