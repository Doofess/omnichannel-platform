package dev.omni.pilot.staff

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.LazyScreen
import dev.omni.pilot.ui.AppIcons
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * The Staff section (plan 36, D332-D334), opened from the Home card. [allowed] is whether the acting role still holds
 * `staff.admin`; when it turns false (the acting role changed) the screen shows nothing and runs [onLost] once (a pop that works in any lifecycle state), so it pops
 * itself. [scope] is the app scope, for the windows' writes. The rows are a lazy list, so a long staff list composes only what is near the window.
 * Tags: `staff`, `staff-list` (the list), and the rows' own.
 */
@Composable
fun StaffScreen(model: StaffListModel, scope: CoroutineScope, allowed: Boolean, onLost: () -> Unit, modifier: Modifier = Modifier) {
    LaunchedEffect(allowed) { if (!allowed) onLost() }
    if (!allowed) return
    // Read here, not inside the lazy content: the content lambda then changes with the state and the list rebuilds.
    val s = model.state.collectAsState().value
    val ctx = LocalStrings.current
    val uiScope = rememberCoroutineScope()
    val windows = rememberStaffWindows()
    LaunchedEffect(model, ctx.lang) { model.load() }
    LazyScreen(title = str(K.STAFF_TITLE), icon = AppIcons.UserCircleGear, modifier = modifier.testTag("staff"), spacing = 12.dp, listTag = "staff-list") {
        staffItems(model, s, windows, ctx, retry = { uiScope.launch { model.load() } })
    }
    StaffWindowsHost(model, windows, scope)
}
