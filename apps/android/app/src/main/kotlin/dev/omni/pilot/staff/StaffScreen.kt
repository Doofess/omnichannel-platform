package dev.omni.pilot.staff

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.calendar.JerusalemTime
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
 * [today] (`YYYY-MM-DD`, Asia/Jerusalem) is the day the rows' tenure counts to; tests fix it. One row is open at a time (S05); Back closes
 * it before the screen is left, and a row whose person left the list is closed.
 * Tags: `staff`, `staff-list` (the list), and the rows' own.
 */
@Composable
fun StaffScreen(
    model: StaffListModel,
    scope: CoroutineScope,
    allowed: Boolean,
    onLost: () -> Unit,
    modifier: Modifier = Modifier,
    today: String = JerusalemTime.today().toString(),
) {
    LaunchedEffect(allowed) { if (!allowed) onLost() }
    if (!allowed) return
    // Read here, not inside the lazy content: the content lambda then changes with the state and the list rebuilds.
    val s = model.state.collectAsState().value
    val ctx = LocalStrings.current
    val uiScope = rememberCoroutineScope()
    val windows = rememberStaffWindows()
    LaunchedEffect(model, ctx.lang) { model.load() }
    // The open row follows its person by staff id: a person who left the list, or who has no control left for this viewer (a
    // promotion above the viewer), closes it, and no other row takes its place. Back is then not held for a row that shows nothing.
    LaunchedEffect(s.rows, s.loaded) {
        val id = windows.expandedId
        if (id != null && s.loaded && s.rows.none { it.staff_id == id && model.hasControl(it) }) windows.expandedId = null
    }
    BackHandler(enabled = windows.expandedId != null) { windows.expandedId = null }
    LazyScreen(title = str(K.STAFF_TITLE), icon = AppIcons.UserCircleGear, modifier = modifier.testTag("staff"), spacing = 12.dp, listTag = "staff-list") {
        staffItems(
            model, s, windows, ctx,
            retry = { uiScope.launch { model.load() } },
            today = today,
            // From the screen's scope: a row that scrolls away must not cancel the read after it took the once-a-minute turn.
            onPhotoExpired = { uiScope.launch { model.onMediaExpired() } },
        )
    }
    StaffWindowsHost(model, windows, scope)
}
