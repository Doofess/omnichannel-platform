package dev.omni.pilot.staff

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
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
 * it before the screen is left, and a row whose person left the list is closed. A card's edit mode follows its person: when it ends
 * for any reason but the question's own answer (the person left, the right to edit went, the save worked), the discard question
 * closes with it, and the form is told whenever the list is read again. A refusal of an access change is cleared whenever an edit
 * mode starts or ends, so the banner above the list shows only one that arrived with no card in edit mode.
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
    // The open row follows its person by staff id: a person who left the list closes it, and no other row takes its place. Back is
    // then not held for a row that shows nothing. A person promoted above the viewer stays open (read-only, no pencil).
    // It also runs when the open id changes, so an id that names no row (a target chosen before the list moved) never keeps Back on.
    LaunchedEffect(s.rows, s.loaded, windows.expandedId) {
        val id = windows.expandedId
        if (id != null && s.loaded && s.rows.none { it.staff_id == id }) {
            windows.expandedId = null
            windows.endEdit()
        }
        // Edit mode follows its person too: a person who left the list ends it, and so does losing the right to edit (the card stays open, read-only).
        // Otherwise the form is told the person was read again, so a field the viewer did not type shows (and later sends) the stored value.
        windows.editing?.let { e ->
            val row = s.rows.firstOrNull { it.staff_id == e.id }
            if (s.loaded && (row == null || !model.mayEditNames(row))) windows.endEdit() else if (s.loaded) e.form.follow()
        }
    }
    // A refusal of an access change belongs to the card that was in edit mode: when an edit mode starts or ends it is cleared.
    LaunchedEffect(windows.editing) { model.clearAccessError() }
    // A good save ends edit mode; the card stays open, and a discard question that was open over it goes with it.
    windows.editing?.let { e ->
        val saved by e.form.done.collectAsState()
        LaunchedEffect(e, saved) { if (saved && windows.editing === e) windows.endEdit() }
    }
    BackHandler(enabled = windows.expandedId != null) { windows.expandedId = null }
    // Composed after the collapse handler, so it wins: Back leaves edit mode first, the next Back collapses the card.
    BackHandler(enabled = windows.editing != null) { windows.leaveEdit {} }
    // Composed last, so it wins: while the ID-check question of a changed number is open, Back closes the question and nothing else.
    val asking = windows.editing?.form?.state?.collectAsState()?.value?.askId == true
    BackHandler(enabled = asking) { windows.editing?.form?.dismissQuestion() }
    LazyScreen(title = str(K.STAFF_TITLE), icon = AppIcons.UserCircleGear, modifier = modifier.testTag("staff"), spacing = 12.dp, listTag = "staff-list") {
        staffItems(
            model, s, windows, ctx,
            retry = { uiScope.launch { model.load() } },
            today = today,
            // From the screen's scope: a row that scrolls away must not cancel the read after it took the once-a-minute turn.
            onPhotoExpired = { uiScope.launch { model.onMediaExpired() } },
            scope = scope,
        )
    }
    StaffWindowsHost(model, windows, scope)
}
