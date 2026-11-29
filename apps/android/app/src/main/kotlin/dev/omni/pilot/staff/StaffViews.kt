package dev.omni.pilot.staff

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.sp
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.omni.pilot.accounts.SessionsRevokeDialog
import dev.omni.pilot.accounts.SessionsRevokeModel
import dev.omni.pilot.api.ClientToMove
import dev.omni.pilot.api.model.StaffRow
import dev.omni.pilot.api.model.StaffRowAccess
import dev.omni.pilot.members.ChoiceChip
import dev.omni.pilot.members.EditNamesModel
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
import dev.omni.pilot.ui.joinName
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
import dev.omni.pilot.ui.OmniPhoneField
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** The row a window is open for (null for add), and in which mode. */
internal data class Opened(val mode: StaffMode, val row: StaffRow?)

/** The question before turning [row]'s access off; [count] is the future appointments it has, null when that could not be read (D499). */
internal data class AccessConfirm(val row: StaffRow, val count: Int?)

/** The question before turning [row]'s access on moves [client]'s number back to staff (D500). */
internal data class MoveConfirm(val row: StaffRow, val client: ClientToMove)

/** The edit mode of the card of [id]: its form, which holds the draft. */
internal class Editing(val id: String, val form: EditNamesModel)

/** The sign-out window open over a staff row, with the model that holds its input. */
internal sealed interface AccountWindow {
    data class Revoke(val model: SessionsRevokeModel) : AccountWindow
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

    /**
     * The card in edit mode and its draft (S06, D512), held here, outside the lazy item, so a list read, a scroll out and back or a
     * recomposition keeps both. One at a time, always the open row.
     */
    internal var editing by mutableStateOf<Editing?>(null)

    /**
     * The question "throw away the changes?" and what to do once it is answered Discard; null when none is open. It belongs to
     * the edit mode that asked it: whatever ends that edit mode other than the question's own answer ([endEdit]) closes it.
     */
    internal var discard by mutableStateOf<(() -> Unit)?>(null)

    /** Ends edit mode because its person left the list, the right to edit went or the save worked; the question about it, if open, goes too. */
    internal fun endEdit() {
        editing = null
        discard = null
    }

    /**
     * Leaves edit mode and then runs [then] (Cancel, Back, the heading, another row's head). With nothing changed it acts at once; with
     * a changed draft it asks first, and Keep returns to the draft while Discard drops it and runs [then]. [then] must not read state
     * that can move while the question is open (which row is open): the caller decides its target when the press happens.
     */
    internal fun leaveEdit(then: () -> Unit) {
        val e = editing
        if (e == null) {
            then()
        } else if (e.form.isDirty()) {
            discard = {
                editing = null
                then()
            }
        } else {
            editing = null
            then()
        }
    }

    /** The staff id of the row that is open (its controls shown), null when none is; one row at a time (S05). Held here so a row scrolling away keeps it. */
    internal var expandedId by mutableStateOf<String?>(null)
}

@Composable
fun rememberStaffWindows(): StaffWindows = remember { StaffWindows() }

/**
 * The staff list's items (D332-D334), for a [dev.omni.pilot.ui.LazyScreen]: Add, the error with Retry, the empty text, then one
 * item per row keyed by its staff id: `#{number}` and the name (with `staff.you` on the actor's own row), the role labels joined
 * with ` · `, and the phone with the `staff.unverified` tag while the person's phone is not verified (D513c). Change roles and the access switch (D499) sit on each
 * row the model allows (so does the account action `staff-revoke-sessions`; the number is changed in the card's edit mode, S07); a row whose access is off is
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
    scope: CoroutineScope,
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
    // With a card in edit mode the refusal shows inside that person's card, next to the switch; the screen clears it when an edit mode starts or ends.
    s.accessError?.takeIf { windows.editing == null }?.let { ref ->
        item(key = "access-error", contentType = "banner") {
            Banner(resolveError(ref, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("staff-access-error"))
        }
    }
    if (s.loaded && s.error == null && s.rows.isEmpty()) {
        item(key = "empty", contentType = "text") { MutedText(str(K.STAFF_EMPTY), Modifier.testTag("staff-empty")) }
    }
    items(s.rows, key = { it.staff_id }, contentType = { "row" }) { row ->
        val uiScope = rememberCoroutineScope()
        val own = row.staff_id == model.ownStaffId
        val localities by model.localities.collectAsState()
        val open = windows.expandedId == row.staff_id
        val onAccess: (Boolean) -> Unit = { on ->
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
        }
        // The guarded controls are part of edit mode only and never on the viewer's own row.
        val edit = windows.editing?.takeIf { it.id == row.staff_id && open }?.let { e ->
            val mayAccess = !own && model.mayAccess(row)
            EditUi(
                form = e.form, contact = !own, phone = e.form.phoneEditable && model.mayRecover(row), localities = localities,
                controls = EditControls(
                    onRoles = if (!own && model.mayChange(row)) ({ windows.opened = Opened(StaffMode.Roles, row) }) else null,
                    onAccess = if (mayAccess) onAccess else null,
                    accessBusy = s.savingId == row.staff_id || windows.accessLoading,
                    accessError = if (mayAccess && s.accessErrorId == row.staff_id) s.accessError else null,
                    onRevoke = if (!own && model.mayRevokeSessions(row)) ({ windows.account = AccountWindow.Revoke(model.revokeWindow(row)) }) else null,
                ),
                onCancel = { windows.leaveEdit {} },
            )
        }
        StaffRowCard(
            row, own = own,
            today = today,
            open = open,
            onToggle = {
                // The target is decided now, at the press; the question may be answered after the list moved.
                val target = if (windows.expandedId == row.staff_id) null else row.staff_id
                windows.leaveEdit { windows.expandedId = target }
            },
            onPhotoExpired = onPhotoExpired,
            edit = edit,
            canEdit = model.mayEditNames(row),
            onEdit = {
                windows.editing = Editing(row.staff_id, model.editForm(row, scope, ctx.lang))
                if (!own) scope.launch { model.loadLocalities() }
            },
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
    windows.discard?.let { go ->
        DiscardDialog(onKeep = { windows.discard = null }, onDiscard = { windows.discard = null; go() })
    }
    // The ID-check question of a changed number (S07): it belongs to the form that asked it, so it goes when that edit mode ends.
    windows.editing?.let { e ->
        val asking by e.form.state.collectAsState()
        if (asking.askId) PhoneChangeDialog(name = e.form.displayName, onConfirm = e.form::confirmIdChecked, onDismiss = e.form::dismissQuestion)
    }
    when (val w = windows.account) {
        // The write runs in the app scope, so the list read after it outlives the window (live check 2026-11-08).
        is AccountWindow.Revoke -> SessionsRevokeDialog(w.model, work = scope, onDone = { windows.account = null }, onDismiss = { windows.account = null })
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
    edit: EditUi?,
    canEdit: Boolean,
    onEdit: () -> Unit,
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
                        if (row.phone_e164 != null || row.phone_verified == false) {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                row.phone_e164?.let { MutedText(isolate(formatPhone(it))) }
                                if (row.phone_verified == false) UnverifiedTag()
                            }
                        }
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
                    StaffPanelHead(row, own, off, tenureWords, photo, canEdit = canEdit && edit == null, onEdit = onEdit, onCollapse = onToggle, onPhotoExpired = onPhotoExpired)
                    StaffFields(row, edit)
                    if (edit != null) StaffEditFoot(row, edit)
                }
            }
        }
    }
}

/**
 * The question before the changes of a card in edit mode are thrown away (S06, D512): Keep returns to the draft, Discard drops it
 * and does what was asked. Tags: `staff-discard`, `staff-discard-keep`, `staff-discard-confirm`.
 */
@Composable
private fun DiscardDialog(onKeep: () -> Unit, onDiscard: () -> Unit) {
    OmniDialog(title = str(K.STAFF_DISCARD_TITLE), onDismiss = onKeep, testTag = "staff-discard") {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OmniButton(str(K.STAFF_DISCARD_KEEP), onClick = onKeep, variant = ButtonVariant.Secondary, modifier = Modifier.weight(1f).testTag("staff-discard-keep"))
            OmniButton(str(K.STAFF_DISCARD_CONFIRM), onClick = onDiscard, variant = ButtonVariant.Danger, modifier = Modifier.weight(1f).testTag("staff-discard-confirm"))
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
 * Tags: `staff-dialog`, `staff-error`, `staff-name-first-he`, `staff-name-last-he`, `staff-name-first-en`, `staff-name-last-en`, `names-missing`, `staff-names`, `staff-phone`, `staff-started-on` (Add), `staff-chip-<role>`, `staff-roles-error`,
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
        StaffMode.Roles -> K.STAFF_ROLES_TITLE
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
                    NameFields("staff-name", s.names, { s.nameErrors[it] }, missing = false, onChange = model::setName, hint = false)
                    OmniPhoneField(
                        value = s.phone, onValueChange = model::setPhone, label = str(K.STAFF_PHONE),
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
                str(K.NAMES_CONFIRM, "he" to (joinName(s.names.firstHe, s.names.lastHe) ?: str(K.NAMES_NONE)), "en" to (joinName(s.names.firstEn, s.names.lastEn) ?: str(K.NAMES_NONE))),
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
