package dev.omni.pilot.staff

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.sp
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import dev.omni.pilot.accounts.RecoveryDialog
import dev.omni.pilot.accounts.RecoveryModel
import dev.omni.pilot.accounts.SessionsRevokeDialog
import dev.omni.pilot.accounts.SessionsRevokeModel
import dev.omni.pilot.api.ClientToMove
import dev.omni.pilot.api.model.StaffRow
import dev.omni.pilot.api.model.StaffRowAccess
import dev.omni.pilot.api.model.StaffRowState
import dev.omni.pilot.members.ChoiceChip
import dev.omni.pilot.members.EditNamesDialog
import dev.omni.pilot.members.StartedOnField
import dev.omni.pilot.branch.Avatar
import dev.omni.pilot.media.RemoteImage
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.NameFields
import dev.omni.pilot.ui.EditButton
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniCard
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.RequiredLabel
import dev.omni.pilot.ui.RoleLine
import dev.omni.pilot.ui.pressable
import dev.omni.pilot.ui.tenure
import dev.omni.pilot.ui.roleIcon
import dev.omni.pilot.ui.formatPhone
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** The row a window is open for (null for add), and in which mode. */
internal data class Opened(val mode: StaffMode, val row: StaffRow?)

/** The question before turning [row]'s access off; [count] is the future appointments it has, null when that could not be read (D499). */
internal data class AccessConfirm(val row: StaffRow, val count: Int?)

/** The question before turning [row]'s access on moves [client]'s number back to staff (D500). */
internal data class MoveConfirm(val row: StaffRow, val client: ClientToMove)

/** The sign-out or number-change window open over a staff row, with the model that holds its input. */
internal sealed interface AccountWindow {
    data class Revoke(val model: SessionsRevokeModel) : AccountWindow

    data class Recover(val model: RecoveryModel) : AccountWindow
}

/** A role's label (`account.role.*`) about another person, so always in the neutral (slash) form, never the viewer's own. */
@Composable
internal fun roleLabel(role: String): String =
    Strings.t("account.role.$role", LocalStrings.current.copy(form = Form.slash), emptyMap())

@Composable
private fun rolesText(roles: List<String>): String = sortRoles(roles).map { roleLabel(it) }.joinToString(" · ")

/** The windows open over the list. They are held by the screen, outside the lazy list, so a row scrolling away never closes one. */
@Stable
class StaffWindows {
    internal var opened by mutableStateOf<Opened?>(null)
    internal var account by mutableStateOf<AccountWindow?>(null)

    /** The turn-off question, once the count has been asked for. */
    internal var accessConfirm by mutableStateOf<AccessConfirm?>(null)

    /** The move question after turning access on was answered `CLIENT_MOVE_CONFIRMATION_REQUIRED` (D500). */
    internal var moveConfirm by mutableStateOf<MoveConfirm?>(null)

    /** True while the count for the question is being read, so a second tap does nothing. */
    internal var accessLoading by mutableStateOf(false)

    /** The row whose names window is open. */
    internal var namesFor by mutableStateOf<StaffRow?>(null)

    /** The staff id of the row that is open (its controls shown), null when none is; one row at a time (S05). Held here so a row scrolling away keeps it. */
    internal var expandedId by mutableStateOf<String?>(null)
}

@Composable
fun rememberStaffWindows(): StaffWindows = remember { StaffWindows() }

/**
 * The staff list's items (D332-D334), for a [dev.omni.pilot.ui.LazyScreen]: Add, the error with Retry, the empty text, then one
 * item per row keyed by its staff id: `#{number}` and the name (with `staff.you` on the actor's own row), the role labels joined
 * with ` · `, `staff.invited` for a person not yet signed in and the phone. Change roles and the access switch (D499) sit on each
 * row the model allows (so do the account actions, `staff-recover` and `staff-revoke-sessions`); a row whose access is off is
 * greyed and tagged. The caller loads the model and shows [StaffWindowsHost].
 * Tags: `staff-error`, `staff-retry`, `staff-access-error`, `staff-empty`, `staff-add`, `staff-row-<id>`, `staff-names` (the names window, `edit-names-*`), `staff-roles`,
 * `staff-access-switch`, `staff-access-tag` (the list's own `staff-list` is the screen's).
 */
fun LazyListScope.staffItems(
    model: StaffListModel,
    s: StaffListState,
    windows: StaffWindows,
    ctx: StringContext,
    retry: () -> Unit,
    today: String,
    onPhotoExpired: () -> Unit,
) {
    if (s.loaded && s.error == null) {
        item(key = "add", contentType = "button") {
            OmniButton(str(K.STAFF_ADD), onClick = { windows.opened = Opened(StaffMode.Add, null) }, modifier = Modifier.testTag("staff-add"), icon = AppIcons.Plus)
        }
    }
    s.error?.let { ref ->
        item(key = "error", contentType = "banner") {
            Banner(resolveError(ref, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("staff-error"))
        }
        item(key = "retry", contentType = "button") {
            OmniButton(str(K.COMMON_RETRY), onClick = retry, modifier = Modifier.testTag("staff-retry"))
        }
    }
    s.accessError?.let { ref ->
        item(key = "access-error", contentType = "banner") {
            Banner(resolveError(ref, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("staff-access-error"))
        }
    }
    if (s.loaded && s.error == null && s.rows.isEmpty()) {
        item(key = "empty", contentType = "text") { MutedText(str(K.STAFF_EMPTY), Modifier.testTag("staff-empty")) }
    }
    items(s.rows, key = { it.staff_id }, contentType = { "row" }) { row ->
        val uiScope = rememberCoroutineScope()
        StaffRowCard(
            row, own = row.staff_id == model.ownStaffId,
            today = today,
            open = windows.expandedId == row.staff_id,
            onToggle = { windows.expandedId = if (windows.expandedId == row.staff_id) null else row.staff_id },
            onPhotoExpired = onPhotoExpired,
            canAccess = model.mayAccess(row), accessBusy = s.savingId == row.staff_id || windows.accessLoading,
            onAccess = { on ->
                if (on) {
                    uiScope.launch { model.setAccess(row, true)?.let { windows.moveConfirm = MoveConfirm(row, it) } }
                } else {
                    windows.accessLoading = true
                    uiScope.launch {
                        try {
                            windows.accessConfirm = AccessConfirm(row, model.futureCount(row))
                        } finally {
                            windows.accessLoading = false
                        }
                    }
                }
            },
            canChange = model.mayChange(row),
            onEdit = {},
            onChange = { windows.opened = Opened(StaffMode.Roles, row) }, canEditNames = model.mayEditNames(row), onNames = { windows.namesFor = row },
            canRevoke = model.mayRevokeSessions(row), canRecover = model.mayRecover(row),
            onRevoke = { windows.account = AccountWindow.Revoke(model.revokeWindow(row)) },
            onRecover = { windows.account = AccountWindow.Recover(model.recoveryWindow(row)) },
        )
    }
}

/** The open window, if any. [scope] is the app scope, so a write is announced even if the screen has gone. */
@Composable
fun StaffWindowsHost(model: StaffListModel, windows: StaffWindows, scope: CoroutineScope) {
    windows.opened?.let { o ->
        val window = remember(o) { model.window(o.mode, o.row, scope) }
        StaffDialog(window, onDone = { windows.opened = null }, onDismiss = { windows.opened = null })
    }
    windows.accessConfirm?.let { q ->
        AccessConfirmDialog(
            q,
            onTurnOff = {
                windows.accessConfirm = null
                scope.launch { model.setAccess(q.row, false) }
            },
            onDismiss = { windows.accessConfirm = null },
        )
    }
    windows.moveConfirm?.let { q ->
        ClientMoveDialog(
            q.client,
            onMove = {
                windows.moveConfirm = null
                scope.launch { model.setAccess(q.row, true, moveClient = true)?.let { windows.moveConfirm = MoveConfirm(q.row, it) } }
            },
            onDismiss = { windows.moveConfirm = null },
        )
    }
    windows.namesFor?.let { row ->
        val names = remember(row) { model.namesWindow(row, scope) }
        val rows by model.state.collectAsState()
        // The row left the list (another manager removed it): the window closes.
        LaunchedEffect(rows, names) { if (names.gone) windows.namesFor = null }
        EditNamesDialog(names, onDone = { windows.namesFor = null }, onDismiss = { windows.namesFor = null })
    }
    when (val w = windows.account) {
        // The write runs in the app scope, so the list read after it outlives the window (live check 2026-11-08).
        is AccountWindow.Revoke -> SessionsRevokeDialog(w.model, work = scope, onDone = { windows.account = null }, onDismiss = { windows.account = null })
        is AccountWindow.Recover -> RecoveryDialog(w.model, work = scope, onDone = { windows.account = null }, onDismiss = { windows.account = null })
        null -> {}
    }
}

@Composable
private fun StaffRowCard(
    row: StaffRow,
    today: String,
    open: Boolean,
    onToggle: () -> Unit,
    onPhotoExpired: () -> Unit,
    own: Boolean,
    canAccess: Boolean,
    accessBusy: Boolean,
    onAccess: (Boolean) -> Unit,
    canChange: Boolean,
    onEdit: () -> Unit,
    onChange: () -> Unit,
    canEditNames: Boolean,
    onNames: () -> Unit,
    canRevoke: Boolean,
    canRecover: Boolean,
    onRevoke: () -> Unit,
    onRecover: () -> Unit,
) {
    val c = LocalOmniColors.current
    val off = row.access == StaffRowAccess.OFF
    // An inactive person's row is greyed: the text takes the muted colour, the tag says why.
    val ink = if (off) c.muted else c.text
    val ctx = LocalStrings.current
    val tenureWords = remember(row.started_on, today, ctx) {
        tenureText(tenure(row.started_on, today)) { key, args -> Strings.t(key, ctx, args) }
    }
    val photo = row.photo?.takeIf { it.content_type.value.startsWith("image/") }
    OmniCard(onClick = null, modifier = Modifier.fillMaxWidth().testTag("staff-row-${row.staff_id}")) {
        Column(Modifier.fillMaxWidth()) {
            if (!open) {
                // The head: the text column, then the round photo at the end side. It is the one tap target that opens the row; every row opens (D512).
                val head = Modifier.fillMaxWidth().testTag("staff-row-head").pressable(onToggle).semantics { expand { onToggle(); true } }
                Row(head.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(str(K.STAFF_NUMBER, "number" to row.staff_number), color = ink, fontWeight = FontWeight.Bold)
                            Text(row.display_name + if (own) " " + str(K.STAFF_YOU) else "", color = ink, modifier = Modifier.weight(1f))
                            if (off) {
                                Text(
                                    str(K.STAFF_ACCESS_OFF_TAG), color = c.text, fontSize = 12.sp,
                                    modifier = Modifier.background(c.border, RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 2.dp).testTag("staff-access-tag"),
                                )
                            }
                        }
                        // The tenure follows the last role after the same separator; inside the tappable head the line is not merged on its own.
                        RoleLine(sortRoles(row.roles).map { it to roleLabel(it) }, ink, LocalTextStyle.current, Modifier.fillMaxWidth(), merge = false, trailing = tenureWords)
                        if (row.state == StaffRowState.INVITED) MutedText(str(K.STAFF_INVITED))
                        row.phone_e164?.let { MutedText(isolate(formatPhone(it))) }
                    }
                    // Decorative: the name beside it already says who this is.
                    RemoteImage(
                        mediaId = photo?.media_id,
                        url = photo?.url,
                        smallUrl = photo?.small_url,
                        contentDescription = null,
                        // An inactive person's photo is dimmed with the text (D499), as on Windows.
                        modifier = Modifier.size(48.dp).alpha(if (off) 0.6f else 1f).clip(CircleShape),
                        targetPx = 144,
                        fallback = { Avatar(row.display_name, 48.dp) },
                        onExpired = onPhotoExpired,
                    )
                }
            } else {
                Column(Modifier.fillMaxWidth().padding(bottom = 12.dp).testTag("staff-row-open"), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    StaffPanelHead(row, own, off, tenureWords, photo, canEdit = canEditNames, onEdit = onEdit, onCollapse = onToggle, onPhotoExpired = onPhotoExpired)
                    if (row.state == StaffRowState.INVITED) MutedText(str(K.STAFF_INVITED), Modifier.padding(horizontal = 12.dp))
                    StaffFields(row)
                    // The S05 controls stay under the fields until edit mode takes them over (Task 7).
                    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (canEditNames || canChange) {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                if (canEditNames) OmniButton(str(K.DETAILS_EDIT), onClick = onNames, variant = ButtonVariant.Secondary, modifier = Modifier.weight(1f).testTag("staff-names"))
                                if (canChange) OmniButton(str(K.STAFF_CHANGE_ROLES), onClick = onChange, variant = ButtonVariant.Secondary, modifier = Modifier.weight(1f).testTag("staff-roles"))
                            }
                        }
                        if (canAccess) {
                            Row(
                                Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp)
                                    .toggleable(value = !off, enabled = !accessBusy, role = Role.Switch, onValueChange = onAccess)
                                    .testTag("staff-access-switch"),
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(str(K.STAFF_ACCESS_LABEL), color = c.text, modifier = Modifier.weight(1f))
                                Switch(
                                    checked = !off,
                                    onCheckedChange = null,
                                    enabled = !accessBusy,
                                    colors = SwitchDefaults.colors(
                                        checkedThumbColor = c.onAccent, checkedTrackColor = c.accent,
                                        uncheckedThumbColor = c.muted, uncheckedTrackColor = c.bg, uncheckedBorderColor = c.border,
                                    ),
                                )
                            }
                        }
                        if (canRecover || canRevoke) {
                            // The account actions sit on their own line: their labels are long, and they are not role administration.
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                if (canRecover) OmniButton(str(K.RECOVERY_ACTION), onClick = onRecover, variant = ButtonVariant.Secondary, modifier = Modifier.weight(1f).testTag("staff-recover"))
                                if (canRevoke) OmniButton(str(K.SESSIONS_REVOKE), onClick = onRevoke, variant = ButtonVariant.Quiet, modifier = Modifier.weight(1f).testTag("staff-revoke-sessions"))
                            }
                        }
                    }
                }
            }
        }
    }
}

/**
 * The question before a person's access is turned off (D499): their name, what it does, the future appointments they still have
 * (left out when the count could not be read), a danger button and Cancel. Nothing is sent before the button.
 * Tags: `staff-access-dialog`, `staff-access-future`, `staff-access-turn-off`, `staff-access-cancel`.
 */
@Composable
private fun AccessConfirmDialog(q: AccessConfirm, onTurnOff: () -> Unit, onDismiss: () -> Unit) {
    val c = LocalOmniColors.current
    OmniDialog(title = str(K.STAFF_ACCESS_CONFIRM_TITLE, "name" to q.row.display_name), onDismiss = onDismiss, testTag = "staff-access-dialog") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(str(K.STAFF_ACCESS_CONFIRM_BODY), color = c.text)
            q.count?.let { Text(str(K.STAFF_ACCESS_CONFIRM_FUTURE, "count" to it), color = c.text, fontWeight = FontWeight.Bold, modifier = Modifier.testTag("staff-access-future")) }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OmniButton(str(K.COMMON_CANCEL), onClick = onDismiss, variant = ButtonVariant.Secondary, modifier = Modifier.weight(1f).testTag("staff-access-cancel"))
                OmniButton(str(K.STAFF_ACCESS_TURN_OFF), onClick = onTurnOff, variant = ButtonVariant.Danger, modifier = Modifier.weight(1f).testTag("staff-access-turn-off"))
            }
        }
    }
}

/**
 * The question before a client's number moves to the branch's staff pool (D500), for a new staff card, a role change that first
 * gives a live grant, or access turned on again: the client's name, what is hidden, frozen and paused, the workouts that freeze, a
 * danger button and Cancel. Nothing is sent before the button.
 * Tags: `staff-move-dialog`, `staff-move-cancel`, `staff-move-confirm`.
 */
@Composable
internal fun ClientMoveDialog(client: ClientToMove, onMove: () -> Unit, onDismiss: () -> Unit) {
    val c = LocalOmniColors.current
    OmniDialog(title = str(K.STAFF_CLIENT_MOVE_TITLE, "name" to client.name), onDismiss = onDismiss, testTag = "staff-move-dialog") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(
                if (client.workoutsLeft == 1) str(K.STAFF_CLIENT_MOVE_BODY_ONE) else str(K.STAFF_CLIENT_MOVE_BODY, "count" to client.workoutsLeft),
                color = c.text,
            )
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OmniButton(str(K.COMMON_CANCEL), onClick = onDismiss, variant = ButtonVariant.Secondary, modifier = Modifier.weight(1f).testTag("staff-move-cancel"))
                OmniButton(str(K.STAFF_CLIENT_MOVE_CONFIRM), onClick = onMove, variant = ButtonVariant.Danger, modifier = Modifier.weight(1f).testTag("staff-move-confirm"))
            }
        }
    }
}

/**
 * The centred window that adds a staff member or changes their roles (D332-D334, D278): the
 * form, then the confirmation, then the send. [onDone] closes it after the write; [onDismiss] closes it without. The role chips
 * come from the model (what the actor may grant, locked ones disabled).
 * Tags: `staff-dialog`, `staff-error`, `staff-name-he`, `staff-name-en`, `names-missing`, `staff-names`, `staff-phone`, `staff-started-on` (Add), `staff-chip-<role>`, `staff-roles-error`,
 * `staff-reason`, `staff-cancel`, `staff-next`, `staff-summary`, `staff-back`, `staff-confirm`.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun StaffDialog(model: StaffWindowModel, onDone: () -> Unit, onDismiss: () -> Unit) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val s by model.state.collectAsState()
    LaunchedEffect(s.done) { if (s.done != null) onDone() }
    val mode = model.mode
    val title = when (mode) {
        StaffMode.Add -> K.STAFF_ADD_TITLE
        StaffMode.Roles -> K.STAFF_CHANGE_ROLES
    }
    OmniDialog(title = str(title), onDismiss = onDismiss, dismissEnabled = !s.busy, canDismiss = { !model.state.value.busy }, testTag = "staff-dialog") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            s.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("staff-error")) }
            if (s.confirming) {
                Column(Modifier.testTag("staff-summary"), verticalArrangement = Arrangement.spacedBy(6.dp)) { Summary(model, s) }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OmniButton(str(K.COMMON_BACK), onClick = model::back, variant = ButtonVariant.Secondary, enabled = !s.busy, modifier = Modifier.weight(1f).testTag("staff-back"))
                    OmniButton(str(K.STAFF_CONFIRM), onClick = model::confirm, busy = s.busy, enabled = !s.dead, modifier = Modifier.weight(1f).testTag("staff-confirm"))
                }
            } else {
                if (mode == StaffMode.Add) {
                    NameFields("staff-name", s.nameHe, s.nameEn, s.heError, s.enError, s.namesMissing, model::setNameHe, model::setNameEn, hint = false)
                    OmniTextField(
                        value = s.phone, onValueChange = model::setPhone, label = str(K.STAFF_PHONE), keyboard = KeyboardType.Phone, ltr = true,
                        error = if (s.phoneError) resolveError("PHONE_INVALID", ctx) else null, modifier = Modifier.testTag("staff-phone"), required = true,
                    )
                    StartedOnField(s.startedOn, model::setStartedOn, Modifier.testTag("staff-started-on"), s.startedOnError?.let { str(it) }, required = true)
                } else {
                    s.row?.let { Text(it.display_name, color = c.text, fontWeight = FontWeight.Bold, modifier = Modifier.testTag("staff-person")) }
                }
                RequiredLabel(str(K.STAFF_ROLES), required = true, modifier = Modifier.testTag("staff-roles-label"), style = MaterialTheme.typography.bodyMedium, color = c.muted)
                val locked = model.locked()
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (r in model.shownRoles()) {
                        // A locked chip shows its role and cannot be switched; the model ignores a tap on it.
                        ChoiceChip(roleLabel(r), r in s.selected, "staff-chip-$r", icon = roleIcon(r)) { model.toggle(r) }
                    }
                }
                if (locked.isNotEmpty()) MutedText(str(K.STAFF_ROLE_LOCKED))
                if (mode == StaffMode.Add && s.rolesError) Text(str(K.STAFF_ROLES_REQUIRED), color = c.danger, modifier = Modifier.testTag("staff-roles-error"))
                if (mode != StaffMode.Add) {
                    OmniTextField(
                        value = s.reason, onValueChange = model::setReason, label = str(K.STAFF_REASON), multiline = true, maxLength = 500,
                        error = if (s.reasonError) str(K.COMMON_REASON_REQUIRED) else null, modifier = Modifier.testTag("staff-reason"), required = true,
                    )
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OmniButton(str(K.COMMON_CANCEL), onClick = onDismiss, variant = ButtonVariant.Secondary, modifier = Modifier.weight(1f).testTag("staff-cancel"))
                    OmniButton(str(K.COMMON_CONTINUE), onClick = model::next, enabled = !model.unchanged(), modifier = Modifier.weight(1f).testTag("staff-next"))
                }
            }
        }
    }
    s.clientMove?.let { ClientMoveDialog(it, onMove = model::confirmMove, onDismiss = model::cancelMove) }
}

/** What the confirmation says: the new person with their roles, or the roles added and removed. */
@Composable
private fun Summary(model: StaffWindowModel, s: StaffWindowState) {
    val c = LocalOmniColors.current
    when (model.mode) {
        StaffMode.Add -> {
            val phone = dev.omni.pilot.onboarding.normalizePhone(s.phone.trim())?.let(::formatPhone) ?: s.phone
            Text(str(K.STAFF_CONFIRM_ADD, "name" to s.shownName(LocalStrings.current.lang).ifEmpty { str(K.PERSON_NO_NAME) }, "phone" to phone, "roles" to rolesText(s.selected)), color = c.text)
            Text(
                str(K.NAMES_CONFIRM, "he" to (s.nameHe.trim().ifEmpty { str(K.NAMES_NONE) }), "en" to (s.nameEn.trim().ifEmpty { str(K.NAMES_NONE) })),
                color = c.text, modifier = Modifier.testTag("staff-names"),
            )
        }
        StaffMode.Roles -> {
            Text(s.row?.display_name ?: "", color = c.text, fontWeight = FontWeight.Bold)
            val (add, remove) = model.diff()
            if (add.isNotEmpty()) Text(str(K.STAFF_ADDED, "roles" to rolesText(add)), color = c.text)
            if (remove.isNotEmpty()) Text(str(K.STAFF_REMOVED, "roles" to rolesText(remove)), color = c.text)
        }
    }
}
