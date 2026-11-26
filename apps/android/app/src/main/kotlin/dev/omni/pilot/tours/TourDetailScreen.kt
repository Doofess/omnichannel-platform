package dev.omni.pilot.tours

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.JoinedSource
import dev.omni.pilot.api.model.Reason
import dev.omni.pilot.api.model.Tour
import dev.omni.pilot.api.model.TourAllowedAction
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.calendar.dateText
import dev.omni.pilot.members.SwitchRow
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.EditButton
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.RequiredLabel
import dev.omni.pilot.ui.WhatsAppButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.formatPhone
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.launch

/**
 * One tour. The buttons are exactly the server's `allowed_actions`; a role that may only read sees none. The guest's name
 * and phone are shown while they exist, and the erased line replaces them afterwards (D398). WhatsApp opens a prepared
 * message in Hebrew or English; there is no call button (D403). Both WhatsApp buttons are WhatsApp-green with WhatsApp's logo (D460). Tags: `tour-detail`, `tour-detail-time`, `tour-gone`,
 * `tour-erased`, `tour-whatsapp-he`, `tour-whatsapp-en`, `tour-title`, `tour-edit-open` (the pencil), `tour-cancel-open`,
 * the switches `tour-attended` and `tour-joined`, `tour-joined-auto`, and the windows
 * `tour-edit-dialog` with `tour-edit-name`/`-phone`, the time fields and giver chips under `tour-edit`, `tour-edit-confirm`,
 * `tour-edit-error`, `tour-edit-saved`; `tour-cancel-dialog` with `tour-reason-<wire>`, `tour-cancel-note`.
 */
@Composable
fun TourDetailScreen(vm: TourDetailViewModel, modifier: Modifier = Modifier) {
    val state by vm.state.collectAsState()
    val extras by vm.extras.collectAsState()
    val ctx = LocalStrings.current
    val c = LocalOmniColors.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(vm) { vm.load() }
    LaunchedEffect(vm) { vm.watch() }

    Screen(title = null, modifier = modifier.testTag("tour-detail")) {
        when (val s = state) {
            TourDetailState.Loading -> MutedText(str(K.COMMON_LOADING))
            TourDetailState.Gone -> Banner(resolveError("NOT_FOUND", ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("tour-gone"))
            is TourDetailState.Failed -> Banner(resolveError(s.error, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("tour-load-error"))
            is TourDetailState.Loaded -> {
                val t = s.tour
                // The pencil sits at the end of the title row (the left in Hebrew): it edits the guest's details and the time together.
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(str(K.TOURS_LABEL), style = MaterialTheme.typography.headlineSmall, color = c.text, modifier = Modifier.weight(1f).semantics { heading() }.testTag("tour-title"))
                    if (vm.offers(TourAllowedAction.MOVE) || (vm.offers(TourAllowedAction.EDIT_GUEST) && t.guest != null)) {
                        EditButton(str(K.TOURS_EDIT), onClick = { scope.launch { vm.openEdit() } }, modifier = Modifier.testTag("tour-edit-open"))
                    }
                }
                extras.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("tour-error")) }
                if (extras.whatsappOpened) Banner(str(K.APPOINTMENTS_REMINDER_OPENED), modifier = Modifier.testTag("tour-whatsapp-opened"))
                if (extras.whatsappMissing) Banner(str(K.APPOINTMENTS_WHATSAPP_MISSING), tone = BannerTone.Danger, modifier = Modifier.testTag("tour-whatsapp-missing"))
                TourFacts(t)
                if (vm.offers(TourAllowedAction.PREPARED_WHATSAPP) && t.guest != null) {
                    MutedText(str(K.TOURS_WHATSAPP))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        WhatsAppButton(str(K.TOURS_WHATSAPP_HE), onClick = { scope.launch { vm.whatsapp("he") } }, modifier = Modifier.weight(1f).testTag("tour-whatsapp-he"))
                        WhatsAppButton(str(K.TOURS_WHATSAPP_EN), onClick = { scope.launch { vm.whatsapp("en") } }, modifier = Modifier.weight(1f).testTag("tour-whatsapp-en"))
                    }
                }
                if (vm.offers(TourAllowedAction.MARK)) {
                    // Arrival is on only when it was marked "came"; unmarked reads like "didn't come", and turning it off sends false.
                    val came = t.attended == true
                    SwitchRow(str(if (came) K.TOURS_ATTENDANCE_CAME else K.TOURS_ATTENDANCE_DIDNT), came, "tour-attended", enabled = !extras.marking) { on -> scope.launch { vm.setAttended(on) } }
                    SwitchRow(str(if (t.joined) K.TOURS_JOINED_YES else K.TOURS_JOINED_NO), t.joined, "tour-joined", enabled = !extras.marking) { on -> scope.launch { vm.setJoined(on) } }
                }
                if (t.joined && t.joined_source == JoinedSource.AUTO) {
                    MutedText(str(K.TOURS_JOINED_AUTO), Modifier.testTag("tour-joined-auto"))
                }
                if (vm.offers(TourAllowedAction.CANCEL)) {
                    OmniButton(str(K.TOURS_CANCEL), onClick = vm::openCancel, variant = ButtonVariant.Danger, modifier = Modifier.testTag("tour-cancel-open"))
                }
                extras.cancel?.let { CancelWindow(vm, t, it) }
                extras.edit?.let { EditWindow(vm, it) }
            }
        }
    }
}

@Composable
private fun TourFacts(t: Tour) {
    val c = LocalOmniColors.current
    val day = dateText(JerusalemTime.localDate(t.starts_at))
    Text(day, color = c.muted)
    Text(
        JerusalemTime.formatRange(t.starts_at, t.ends_at),
        color = c.text, fontWeight = FontWeight.Bold,
        style = MaterialTheme.typography.headlineMedium.merge(TextStyle(textDirection = TextDirection.Ltr)),
        modifier = Modifier.testTag("tour-detail-time"),
    )
    val guest = t.guest
    if (guest != null) {
        Text(guest.name, color = c.text, style = MaterialTheme.typography.titleLarge, modifier = Modifier.testTag("tour-guest-name"))
        Text(formatPhone(guest.phone_e164), color = c.text, style = TextStyle(textDirection = TextDirection.Ltr), modifier = Modifier.testTag("tour-guest-phone"))
    } else {
        MutedText(str(K.TOURS_ERASED), Modifier.testTag("tour-erased"))
    }
    MutedText(str(K.TOURS_GIVER) + ": " + t.giver_name)
    // The giver's access to the branch is off (D499): the tour can only be cancelled or handed to another giver.
    if (t.provider_access_off == true) MutedText(str(K.TOURS_GIVER_ACCESS_OFF, "name" to t.giver_name), Modifier.testTag("tour-provider-off"))
    if (t.outside_branch_hours == true) Text(str(K.APPOINTMENTS_OUTSIDE_HOURS), color = c.text, fontWeight = FontWeight.Bold)
    t.cancel_reason?.let { r ->
        val key = when (r.value) {
            "guest_cancelled" -> K.TOURS_REASON_GUEST_CANCELLED
            "guest_no_answer" -> K.TOURS_REASON_GUEST_NO_ANSWER
            else -> K.TOURS_REASON_OTHER
        }
        Text(str(K.TOURS_CANCEL) + ": " + str(key) + (t.cancel_note?.let { " - $it" } ?: ""), color = c.text, modifier = Modifier.testTag("tour-cancel-reason"))
    }
}

@Composable
private fun ChoiceRow(content: @Composable () -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) { content() }
}

/** A selectable chip; the tick and bold type, not the colour alone, show that it is chosen. */
@Composable
private fun Choice(label: String, on: Boolean, tag: String, onClick: () -> Unit) {
    val c = LocalOmniColors.current
    Surface(
        modifier = Modifier.defaultMinSize(minWidth = 72.dp, minHeight = 48.dp).selectable(selected = on, role = Role.RadioButton, onClick = onClick).testTag(tag),
        shape = RoundedCornerShape(24.dp),
        color = if (on) c.accent else c.bg,
        border = BorderStroke(2.dp, if (on) c.text else c.border),
    ) {
        Row(Modifier.padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text((if (on) "✓ " else "") + label, color = if (on) c.onAccent else c.text, fontWeight = if (on) FontWeight.Bold else FontWeight.Normal)
        }
    }
}

private fun startText(t: Tour) = JerusalemTime.formatTime(t.starts_at)

@Composable
private fun CancelWindow(vm: TourDetailViewModel, t: Tour, form: TourCancelForm) {
    val ctx = LocalStrings.current
    val scope = rememberCoroutineScope()
    OmniDialog(title = str(K.TOURS_CONFIRM_CANCEL, "time" to startText(t)), onDismiss = vm::closeCancel, dismissEnabled = !form.busy, testTag = "tour-cancel-dialog") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            form.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("tour-cancel-error")) }
            RequiredLabel(str(K.APPOINTMENTS_REASON), required = true, modifier = Modifier.testTag("tour-reason-label"))
            ChoiceRow {
                Choice(str(K.TOURS_REASON_GUEST_CANCELLED), form.reason == Reason.guest_cancelled, "tour-reason-guest_cancelled") { vm.setCancelReason("guest_cancelled") }
                Choice(str(K.TOURS_REASON_GUEST_NO_ANSWER), form.reason == Reason.guest_no_answer, "tour-reason-guest_no_answer") { vm.setCancelReason("guest_no_answer") }
                Choice(str(K.TOURS_REASON_OTHER), form.reason == Reason.other, "tour-reason-other") { vm.setCancelReason("other") }
            }
            if (form.reasonMissing) MutedText(str(K.COMMON_REASON_REQUIRED), Modifier.testTag("tour-reason-missing"))
            if (form.reason == Reason.other) {
                OmniTextField(form.note, onValueChange = vm::setCancelNote, label = str(K.TOURS_NOTE), multiline = true, maxLength = TOUR_NOTE_MAX, modifier = Modifier.testTag("tour-cancel-note"))
            }
            OmniButton(str(K.TOURS_CANCEL), onClick = { scope.launch { vm.confirmCancel() } }, variant = ButtonVariant.Danger, busy = form.busy, modifier = Modifier.testTag("tour-cancel-confirm"))
        }
    }
}

@Composable
private fun EditWindow(vm: TourDetailViewModel, form: TourEditForm) {
    val ctx = LocalStrings.current
    val scope = rememberCoroutineScope()
    OmniDialog(title = str(K.TOURS_EDIT_TITLE), onDismiss = vm::closeEdit, dismissEnabled = !form.busy, testTag = "tour-edit-dialog") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (form.timeSaved) Banner(str(K.TOURS_EDIT_TIME_SAVED), modifier = Modifier.testTag("tour-edit-saved"))
            form.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("tour-edit-error")) }
            if (form.guest) {
                OmniTextField(form.name, onValueChange = vm::setEditName, label = str(K.TOURS_GUEST_NAME), error = if (form.nameMissing) str(K.DETAILS_REQUIRED) else null, maxLength = TOUR_NAME_MAX, modifier = Modifier.testTag("tour-edit-name"), required = true)
                OmniTextField(form.phone, onValueChange = vm::setEditPhone, label = str(K.TOURS_GUEST_PHONE), keyboard = KeyboardType.Phone, ltr = true, error = form.phoneError?.let { resolveError(it, ctx) }, modifier = Modifier.testTag("tour-edit-phone"), required = true)
            }
            if (form.moves) {
                TourTimeFields(slot = form.slot, onDay = vm::editDay, onStep = vm::editStep, onNow = { vm.editNow() }, tag = "tour-edit")
                if (vm.mayChangeGiver && form.givers.isNotEmpty()) {
                    TourGiverChips(form.givers, form.giverId, onPick = vm::editGiver, tag = "tour-edit")
                }
            }
            OmniButton(str(K.TOURS_SAVE), onClick = { scope.launch { vm.confirmEdit() } }, busy = form.busy, modifier = Modifier.testTag("tour-edit-confirm"), icon = AppIcons.FloppyDisk)
        }
    }
}
