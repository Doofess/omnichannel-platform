package dev.omni.pilot.staff

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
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
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniCard
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** The row a window is open for (null for add), and in which mode. */
private data class Opened(val mode: StaffMode, val row: StaffRow?)

/** The sign-out or number-change window open over a staff row, with the model that holds its input. */
private sealed interface AccountWindow {
    data class Revoke(val model: SessionsRevokeModel) : AccountWindow

    data class Recover(val model: RecoveryModel) : AccountWindow
}

/** A role's label (`account.role.*`) about another person, so always in the neutral (slash) form, never the viewer's own. */
@Composable
private fun roleLabel(role: String): String =
    Strings.t("account.role.$role", LocalStrings.current.copy(form = Form.slash), emptyMap())

@Composable
private fun rolesText(roles: List<String>): String = sortRoles(roles).map { roleLabel(it) }.joinToString(" · ")

/**
 * The staff list (D332-D334): `#{number}` and the name (with `staff.you` on the actor's own row), the role labels joined with
 * ` · `, `staff.invited` for a person not yet signed in and the phone. Add sits above the list; Change roles and Remove from
 * branch sit on each row the model allows (so do the account actions, `staff-recover` and `staff-revoke-sessions`). [scope] is the app scope, so a write is announced even if the window has gone.
 * Tags: `staff-list`, `staff-error`, `staff-retry`, `staff-empty`, `staff-add`, `staff-row-<id>`, `staff-roles`, `staff-remove`.
 */
@Composable
fun StaffList(model: StaffListModel, scope: CoroutineScope, modifier: Modifier = Modifier) {
    val s by model.state.collectAsState()
    val ctx = LocalStrings.current
    val uiScope = rememberCoroutineScope()
    var opened by remember { mutableStateOf<Opened?>(null) }
    var account by remember { mutableStateOf<AccountWindow?>(null) }
    LaunchedEffect(model) { model.load() }
    Column(modifier.fillMaxWidth().testTag("staff-list"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (s.loaded && s.error == null) {
            OmniButton(str(K.STAFF_ADD), onClick = { opened = Opened(StaffMode.Add, null) }, modifier = Modifier.testTag("staff-add"))
        }
        s.error?.let { ref ->
            Banner(resolveError(ref, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("staff-error"))
            OmniButton(str(K.COMMON_RETRY), onClick = { uiScope.launch { model.load() } }, modifier = Modifier.testTag("staff-retry"))
        }
        if (s.loaded && s.error == null && s.rows.isEmpty()) MutedText(str(K.STAFF_EMPTY), Modifier.testTag("staff-empty"))
        for (row in s.rows) {
            StaffRowCard(
                row, own = row.staff_id == model.ownStaffId,
                canChange = model.mayChange(row), canRemove = model.mayRemove(row),
                onChange = { opened = Opened(StaffMode.Roles, row) }, onRemove = { opened = Opened(StaffMode.Remove, row) },
                canRevoke = model.mayRevokeSessions(row), canRecover = model.mayRecover(row),
                onRevoke = { account = AccountWindow.Revoke(model.revokeWindow(row)) },
                onRecover = { account = AccountWindow.Recover(model.recoveryWindow(row)) },
            )
        }
    }
    opened?.let { o ->
        val window = remember(o) { model.window(o.mode, o.row, scope) }
        StaffDialog(window, onDone = { opened = null }, onDismiss = { opened = null })
    }
    when (val w = account) {
        // The write runs in the app scope, so the list read after it outlives the window (live check 2026-11-08).
        is AccountWindow.Revoke -> SessionsRevokeDialog(w.model, work = scope, onDone = { account = null }, onDismiss = { account = null })
        is AccountWindow.Recover -> RecoveryDialog(w.model, work = scope, onDone = { account = null }, onDismiss = { account = null })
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
            row.phone_e164?.let { MutedText(isolate(it)) }
            if (canChange || canRemove) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (canChange) OmniButton(str(K.STAFF_CHANGE_ROLES), onClick = onChange, variant = ButtonVariant.Secondary, modifier = Modifier.weight(1f).testTag("staff-roles"))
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
 * Tags: `staff-dialog`, `staff-error`, `staff-name`, `staff-phone`, `staff-form-<x>`, `staff-chip-<role>`, `staff-roles-error`,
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
                    // An empty name blocks Continue with no message text (the field turns red).
                    OmniTextField(
                        value = s.name, onValueChange = model::setName, label = str(K.STAFF_NAME), maxLength = 120,
                        error = if (s.nameError) " " else null, modifier = Modifier.testTag("staff-name"),
                    )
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
            val phone = dev.omni.pilot.onboarding.normalizePhone(s.phone.trim()) ?: s.phone
            Text(str(K.STAFF_CONFIRM_ADD, "name" to s.name.trim(), "phone" to isolate(phone), "roles" to rolesText(s.selected)), color = c.text)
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
