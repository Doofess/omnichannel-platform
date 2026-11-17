package dev.omni.pilot.staff

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import dev.omni.pilot.accounts.RecoveryDialog
import dev.omni.pilot.accounts.RecoveryModel
import dev.omni.pilot.accounts.SessionsRevokeDialog
import dev.omni.pilot.accounts.SessionsRevokeModel
import dev.omni.pilot.api.model.StaffRow
import dev.omni.pilot.api.model.StaffRowState
import dev.omni.pilot.members.ChoiceChip
import dev.omni.pilot.members.EditNamesDialog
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
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniCard
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.formatPhone
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.CoroutineScope

/** The row a window is open for (null for add), and in which mode. */
internal data class Opened(val mode: StaffMode, val row: StaffRow?)

/** The sign-out or number-change window open over a staff row, with the model that holds its input. */
internal sealed interface AccountWindow {
    data class Revoke(val model: SessionsRevokeModel) : AccountWindow

    data class Recover(val model: RecoveryModel) : AccountWindow
}

/** A role's label (`account.role.*`) about another person, so always in the neutral (slash) form, never the viewer's own. */
@Composable
private fun roleLabel(role: String): String =
    Strings.t("account.role.$role", LocalStrings.current.copy(form = Form.slash), emptyMap())

@Composable
private fun rolesText(roles: List<String>): String = sortRoles(roles).map { roleLabel(it) }.joinToString(" · ")

/** The windows open over the list. They are held by the screen, outside the lazy list, so a row scrolling away never closes one. */
@Stable
class StaffWindows {
    internal var opened by mutableStateOf<Opened?>(null)
    internal var account by mutableStateOf<AccountWindow?>(null)

    /** The row whose names window is open. */
    internal var namesFor by mutableStateOf<StaffRow?>(null)
}

@Composable
fun rememberStaffWindows(): StaffWindows = remember { StaffWindows() }

/**
 * The staff list's items (D332-D334), for a [dev.omni.pilot.ui.LazyScreen]: Add, the error with Retry, the empty text, then one
 * item per row keyed by its staff id: `#{number}` and the name (with `staff.you` on the actor's own row), the role labels joined
 * with ` · `, `staff.invited` for a person not yet signed in and the phone. Change roles and Remove from branch sit on each row
 * the model allows (so do the account actions, `staff-recover` and `staff-revoke-sessions`). The caller loads the model and
 * shows [StaffWindowsHost].
 * Tags: `staff-error`, `staff-retry`, `staff-empty`, `staff-add`, `staff-row-<id>`, `staff-names` (the names window, `edit-names-*`), `staff-roles`, `staff-remove` (the list's own `staff-list` is the screen's).
 */
fun LazyListScope.staffItems(model: StaffListModel, s: StaffListState, windows: StaffWindows, ctx: StringContext, retry: () -> Unit) {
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
    if (s.loaded && s.error == null && s.rows.isEmpty()) {
        item(key = "empty", contentType = "text") { MutedText(str(K.STAFF_EMPTY), Modifier.testTag("staff-empty")) }
    }
    items(s.rows, key = { it.staff_id }, contentType = { "row" }) { row ->
        StaffRowCard(
            row, own = row.staff_id == model.ownStaffId,
            canChange = model.mayChange(row), canRemove = model.mayRemove(row),
            onChange = { windows.opened = Opened(StaffMode.Roles, row) }, canEditNames = model.mayEditNames(row), onNames = { windows.namesFor = row }, onRemove = { windows.opened = Opened(StaffMode.Remove, row) },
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
    own: Boolean,
    canChange: Boolean,
    canRemove: Boolean,
    onChange: () -> Unit,
    canEditNames: Boolean,
    onNames: () -> Unit,
    onRemove: () -> Unit,
    canRevoke: Boolean,
    canRecover: Boolean,
    onRevoke: () -> Unit,
    onRecover: () -> Unit,
) {
    val c = LocalOmniColors.current
    OmniCard(onClick = null, modifier = Modifier.fillMaxWidth().testTag("staff-row-${row.staff_id}")) {
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(str(K.STAFF_NUMBER, "number" to row.staff_number), color = c.text, fontWeight = FontWeight.Bold)
                Text(row.display_name + if (own) " " + str(K.STAFF_YOU) else "", color = c.text, modifier = Modifier.weight(1f))
            }
            Text(rolesText(row.roles), color = c.text)
            if (row.state == StaffRowState.INVITED) MutedText(str(K.STAFF_INVITED))
            row.phone_e164?.let { MutedText(isolate(formatPhone(it))) }
            if (canEditNames) {
                OmniButton(str(K.NAMES_EDIT), onClick = onNames, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("staff-names"), icon = AppIcons.PencilSimple)
            }
            if (canChange || canRemove) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (canChange) OmniButton(str(K.STAFF_CHANGE_ROLES), onClick = onChange, variant = ButtonVariant.Secondary, modifier = Modifier.weight(1f).testTag("staff-roles"), icon = AppIcons.PencilSimple)
                    if (canRemove) OmniButton(str(K.STAFF_REMOVE), onClick = onRemove, variant = ButtonVariant.Quiet, modifier = Modifier.weight(1f).testTag("staff-remove"))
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

/**
 * The centred window that adds a staff member, changes their roles or removes them from the branch (D332-D334, D278): the
 * form, then the confirmation, then the send. [onDone] closes it after the write; [onDismiss] closes it without. The role chips
 * come from the model (what the actor may grant, locked ones disabled).
 * Tags: `staff-dialog`, `staff-error`, `staff-name-he`, `staff-name-en`, `names-missing`, `staff-names`, `staff-phone`, `staff-form-<x>`, `staff-chip-<role>`, `staff-roles-error`,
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
        StaffMode.Remove -> K.STAFF_REMOVE_TITLE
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
                    NameFields("staff-name", s.nameHe, s.nameEn, s.heError, s.enError, s.namesMissing, model::setNameHe, model::setNameEn)
                    OmniTextField(
                        value = s.phone, onValueChange = model::setPhone, label = str(K.STAFF_PHONE), keyboard = KeyboardType.Phone, ltr = true,
                        error = if (s.phoneError) resolveError("PHONE_INVALID", ctx) else null, modifier = Modifier.testTag("staff-phone"),
                    )
                    MutedText(str(K.ACCOUNT_FORM_LABEL))
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        for ((value, key) in FORM_CHOICES) ChoiceChip(str(key), s.form == value, "staff-form-$value") { model.setForm(value) }
                    }
                } else {
                    s.row?.let { Text(it.display_name, color = c.text, fontWeight = FontWeight.Bold, modifier = Modifier.testTag("staff-person")) }
                }
                if (mode != StaffMode.Remove) {
                    MutedText(str(K.STAFF_ROLES))
                    val locked = model.locked()
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (r in model.shownRoles()) {
                            // A locked chip shows its role and cannot be switched; the model ignores a tap on it.
                            ChoiceChip(roleLabel(r), r in s.selected, "staff-chip-$r") { model.toggle(r) }
                        }
                    }
                    if (locked.isNotEmpty()) MutedText(str(K.STAFF_ROLE_LOCKED))
                    if (mode == StaffMode.Add && s.rolesError) Text(str(K.STAFF_ROLES_REQUIRED), color = c.danger, modifier = Modifier.testTag("staff-roles-error"))
                }
                if (mode != StaffMode.Add) {
                    OmniTextField(
                        value = s.reason, onValueChange = model::setReason, label = str(K.STAFF_REASON), multiline = true, maxLength = 500,
                        error = if (s.reasonError) str(K.COMMON_REASON_REQUIRED) else null, modifier = Modifier.testTag("staff-reason"),
                    )
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OmniButton(str(K.COMMON_CANCEL), onClick = onDismiss, variant = ButtonVariant.Secondary, modifier = Modifier.weight(1f).testTag("staff-cancel"))
                    OmniButton(str(K.COMMON_CONTINUE), onClick = model::next, enabled = !model.unchanged(), modifier = Modifier.weight(1f).testTag("staff-next"))
                }
            }
        }
    }
}

private val FORM_CHOICES = listOf(
    "masculine" to K.ACCOUNT_FORM_MASCULINE,
    "feminine" to K.ACCOUNT_FORM_FEMININE,
    "prefer_not_to_say" to K.ACCOUNT_FORM_PREFER_NOT_TO_SAY,
)

/** What the confirmation says: the new person with their roles, the roles added and removed, or the removal. */
@Composable
private fun Summary(model: StaffWindowModel, s: StaffWindowState) {
    val c = LocalOmniColors.current
    when (model.mode) {
        StaffMode.Add -> {
            val phone = dev.omni.pilot.onboarding.normalizePhone(s.phone.trim())?.let(::formatPhone) ?: s.phone
            Text(str(K.STAFF_CONFIRM_ADD, "name" to s.shownName(LocalStrings.current.lang), "phone" to phone, "roles" to rolesText(s.selected)), color = c.text)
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
        StaffMode.Remove -> Text(str(K.STAFF_CONFIRM_REMOVE, "name" to (s.row?.display_name ?: "")), color = c.text)
    }
}
