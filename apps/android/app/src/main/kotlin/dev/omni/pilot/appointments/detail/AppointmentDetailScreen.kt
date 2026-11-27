package dev.omni.pilot.appointments.detail

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.staff.isStaff
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.AppointmentColourSource
import dev.omni.pilot.api.model.AppointmentCredit
import dev.omni.pilot.api.model.AppointmentPartnerCredit
import dev.omni.pilot.api.model.AppointmentPartnerCreditSource
import dev.omni.pilot.api.model.AppointmentCreditSource
import dev.omni.pilot.api.model.AppointmentProviderKind
import dev.omni.pilot.appointments.ColourBar
import dev.omni.pilot.appointments.ColourDot
import dev.omni.pilot.appointments.ColourWindow
import dev.omni.pilot.appointments.blockLook
import dev.omni.pilot.appointments.colourNameKey
import dev.omni.pilot.appointments.typeName
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.calendar.dateText
import dev.omni.pilot.calendar.longDate
import dev.omni.pilot.ui.drawsIcon
import java.time.LocalDate
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.EditButton
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.WhatsAppButton
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.launch

/**
 * One appointment, with only the buttons the server allows this viewer (port of `AppointmentDetail.tsx`). Move leaves
 * through [onMove]; cancel and a couple's which-member question are centred pop-ups (D236). Opening WhatsApp is not
 * delivery, so the page only ever says it was opened. The contact and reminder buttons are WhatsApp buttons (green, WhatsApp's logo, D460).
 * Tags: `appointment-detail`, `appt-title`, `appt-gone`, `appt-error`, `appt-cancelled`, `appt-member-link`,
 * `appt-partner-link` (staff only; both open the member page), `appt-credit`, `appt-credit-expired`, `appt-outside-hours`, `appt-cancel-reason`, `whatsapp-missing`,
 * `contact-open`, `reminder-open`, `reminder-dialog`, `reminder-member`, `reminder-partner`, `reminder-note`,
 * `move-open`, `handoff-open`, `duration-open`, `cancel-open`, `colour-open` (a 48 dp dot button at the end of the title row, every viewer, hidden once cancelled; the window is `ColourWindow`),
 * `appt-credit-usage`, `appt-credit-name`, `appt-partner-credit`, `appt-partner-credit-usage`, `appt-partner-credit-name`, `appt-partner-credit-expired`; each warning's icon is `<tag>-icon`.
 */
@Composable
fun AppointmentDetailScreen(
    vm: AppointmentDetailViewModel,
    onMove: (String) -> Unit,
    onHandoff: (String) -> Unit,
    modifier: Modifier = Modifier,
    onOpenMember: (String) -> Unit = {},
) {
    val state by vm.state.collectAsState()
    val extras by vm.extras.collectAsState()
    val ctx = LocalStrings.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(vm) { vm.load() }
    LaunchedEffect(vm) { vm.watch() }

    Screen(title = str(K.APPOINTMENTS_DETAIL), icon = AppIcons.CalendarCheck, modifier = modifier.testTag("appointment-detail"), clearNote = true) {
        when (val s = state) {
            DetailState.Loading -> Unit
            DetailState.Gone -> Text(str(K.INBOX_GONE), color = LocalOmniColors.current.text, modifier = Modifier.testTag("appt-gone"))
            is DetailState.Failed -> {
                Banner(resolveError(s.error, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("appt-error"))
                OmniButton(str(K.COMMON_RETRY), onClick = { scope.launch { vm.load() } }, modifier = Modifier.testTag("appt-retry"))
            }
            is DetailState.Loaded -> Body(vm, s.appt, s.viewer, extras, onMove, onHandoff, onOpenMember)
        }
    }

    val loaded = (state as? DetailState.Loaded)?.appt
    val form = extras.cancel
    if (loaded != null && form != null) {
        CancelDialog(
            appt = loaded, noChargeCancel = vm.noChargeCancel, form = form,
            onReason = vm::setCancelReason, onReturnCredit = vm::setReturnCredit,
            onConfirm = { scope.launch { vm.confirmCancel() } }, onDismiss = vm::closeCancel,
            askNoChargeOffered = vm.askNoChargeOffered, onAskNoCharge = vm::setAskNoCharge,
        )
    }
    extras.duration?.let { DurationDialog(it, onDismiss = vm::closeDuration) }
    val colour = extras.colour
    if (loaded != null && colour != null) {
        ColourWindow(
            title = str(K.COLOUR_SHEET_TITLE),
            selected = loaded.colour.key.takeIf { loaded.colour.source == AppointmentColourSource.APPOINTMENT },
            inherited = colour.inherited, onPick = { vm.pickColour(it) }, onDismiss = vm::closeColour,
        )
    }
    if (loaded != null && extras.choosing && loaded.partner_member_id != null) {
        val language = ctx.lang.name
        OmniDialog(title = str(K.APPOINTMENTS_REMINDER_TITLE), onDismiss = vm::dismissChoosing, testTag = "reminder-dialog") {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(str(K.APPOINTMENTS_REMINDER_WHO), color = LocalOmniColors.current.text)
                WhatsAppButton(
                    loaded.member.display_name.orEmpty(), onClick = { scope.launch { vm.reminder(loaded.member.id, language) } },
                    modifier = Modifier.testTag("reminder-member"),
                )
                WhatsAppButton(
                    loaded.partner_display_name.orEmpty(), onClick = { scope.launch { vm.reminder(loaded.partner_member_id, language) } },
                    modifier = Modifier.testTag("reminder-partner"),
                )
            }
        }
    }
}

/** A member's name that opens their page: underlined, at least 48 dp tall, announced as a button. */
@Composable
private fun NameLink(name: String, tag: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Text(
        name, color = LocalOmniColors.current.text, textDecoration = TextDecoration.Underline,
        modifier = modifier.testTag(tag).clickable(role = Role.Button, onClick = onClick)
            .defaultMinSize(minHeight = 48.dp).wrapContentHeight(Alignment.CenterVertically),
    )
}

/** A member's name link with a chevron at its end (it mirrors in right-to-left): the row says "opens their page". */
@Composable
private fun PersonRow(name: String, tag: String, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        // The link keeps its own width (an underline under the name only); the chevron follows the row's end.
        Box(Modifier.weight(1f)) { NameLink(name, tag, onClick = onClick) }
        Icon(AppIcons.CaretRight, contentDescription = null, tint = LocalOmniColors.current.muted, modifier = Modifier.size(20.dp))
    }
}

/** The viewer's private colour for this appointment, at the end of the title row: a 48 dp button holding the dot. Every viewer has one. */
@Composable
private fun ColourDotButton(appt: Appointment, onOpen: () -> Unit) {
    val row = str(K.COLOUR_ROW)
    val name = str(colourNameKey(appt.colour.key))
    Box(
        Modifier.size(48.dp).clickable(role = Role.Button, onClick = onOpen)
            .semantics(mergeDescendants = true) { contentDescription = "$row: $name" }
            .testTag("colour-open"),
        contentAlignment = Alignment.Center,
    ) { ColourDot(appt.colour.key) }
}

/** A group separator: the app's 1 dp hairline. */
@Composable
private fun GroupDivider() {
    Box(Modifier.fillMaxWidth().height(1.dp).background(LocalOmniColors.current.border))
}

/** A warning: a leading icon plus the text, never colour alone. The icon is tagged `<tag>-icon`. */
@Composable
private fun WarningRow(text: String, tag: String) {
    val c = LocalOmniColors.current
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
        Icon(AppIcons.Warning, contentDescription = null, tint = c.text, modifier = Modifier.size(20.dp).drawsIcon("$tag-icon", AppIcons.Warning))
        Text(text, color = c.text, modifier = Modifier.weight(1f).testTag(tag))
    }
}

/** What either side's credit says about its package; the two generated classes map to this one shape. */
private class PackageShape(val number: Int, val count: Int, val used: Int, val expiresOn: String?, val free: Boolean)

private class CreditShape(val returned: Boolean, val override: Boolean, val expiredNow: Boolean, val detail: PackageShape?)

private fun AppointmentCredit.shape() = CreditShape(
    returned, source == AppointmentCreditSource.MANAGER_OVERRIDE, package_expired_now == true,
    package_detail?.let { PackageShape(it.number, it.count, it.used, it.expires_on, it.free) },
)

private fun AppointmentPartnerCredit.shape() = CreditShape(
    returned, source == AppointmentPartnerCreditSource.MANAGER_OVERRIDE, package_expired_now == true,
    package_detail?.let { PackageShape(it.number, it.count, it.used, it.expires_on, it.free) },
)

/** One side's package block: [name] (a couples session only), the primary line, the usage line and the expired warning. */
@Composable
private fun CreditBlock(credit: CreditShape, counselling: Boolean, name: String?, tag: String, nameTag: String) {
    val c = LocalOmniColors.current
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        if (name != null) MutedText(name, Modifier.testTag(nameTag))
        val d = credit.detail
        val line = when {
            credit.returned -> str(if (counselling) K.APPOINTMENTS_CREDIT_RETURNED_COUNSELLING else K.APPOINTMENTS_CREDIT_RETURNED)
            credit.override -> str(if (counselling) K.APPOINTMENTS_CREDIT_OVERRIDE_COUNSELLING else K.APPOINTMENTS_CREDIT_OVERRIDE)
            d == null -> str(K.APPOINTMENTS_CREDIT_PACKAGE)
            d.free -> str(K.APPOINTMENTS_CREDIT_FREE)
            d.count == 1 -> str(if (counselling) K.APPOINTMENTS_CREDIT_SINGLE_COUNSELLING else K.APPOINTMENTS_CREDIT_SINGLE)
            else -> str(
                if (counselling) K.APPOINTMENTS_CREDIT_PACKAGE_NUMBER_COUNSELLING else K.APPOINTMENTS_CREDIT_PACKAGE_NUMBER,
                "n" to d.number, "count" to d.count,
            )
        }
        Text(line, color = c.text, modifier = Modifier.testTag(tag))
        if (d != null && !credit.returned && !credit.override) {
            // The date is formatted as the member page's package rows format it.
            val expiry = d.expiresOn?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
            MutedText(
                if (expiry != null) str(K.PACKAGES_ROW, "used" to d.used, "count" to d.count, "date" to longDate(expiry))
                else str(K.PACKAGES_ROW_NO_EXPIRY, "used" to d.used, "count" to d.count),
                Modifier.testTag("$tag-usage"),
            )
        }
        if (credit.expiredNow) WarningRow(str(K.APPOINTMENTS_CREDIT_EXPIRED), "$tag-expired")
    }
}

private val LtrStyle = TextStyle(textDirection = TextDirection.Ltr)

@Composable
private fun Body(
    vm: AppointmentDetailViewModel, appt: Appointment, viewer: ActingRole, extras: DetailExtras, onMove: (String) -> Unit,
    onHandoff: (String) -> Unit, onOpenMember: (String) -> Unit,
) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val scope = rememberCoroutineScope()
    val look = blockLook(appt)
    val staff = viewer.isStaff()
    val counselling = appt.provider.kind == AppointmentProviderKind.CONSULTANT
    val struck = if (look.cancelled) TextDecoration.LineThrough else null

    // 1. Headline: the colour bar beside the title (with the colour dot at its end), the date, the time, then the cancelled and history lines.
    Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        ColourBar(look)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
                Text(
                    typeName(appt), color = c.text, textDecoration = struck, style = MaterialTheme.typography.headlineSmall,
                    modifier = Modifier.weight(1f).semantics { heading() }.testTag("appt-title"),
                )
                if (!look.cancelled) ColourDotButton(appt, vm::openColour)
            }
            Text(dateText(JerusalemTime.localDate(appt.starts_at)), color = c.text)
            // The length pencil ends the time row (the left in Hebrew); it shows under the old action's rule.
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                // The range reads left to right, so it keeps its own width inside a Box: the Box's start follows the layout (the right in Hebrew).
                Box(Modifier.weight(1f)) {
                    Text(JerusalemTime.formatRange(appt.starts_at, appt.ends_at), color = c.text, style = LtrStyle, modifier = Modifier.testTag("appt-range"))
                }
                if (DetailAction.Duration in appt.detailActions(viewer, vm.staff)) EditButton(str(K.DURATION_ACTION), onClick = vm::openDuration, modifier = Modifier.testTag("duration-open"))
            }
            if (look.cancelled) Text(str(K.APPOINTMENTS_CANCELLED), color = c.muted, modifier = Modifier.testTag("appt-cancelled"))
            if (appt.history) MutedText(str(K.APPOINTMENTS_HISTORY_TAG))
        }
    }

    // 2. People: staff open the member (and the partner) from a row with a chevron; every viewer gets the provider line.
    val providerName = appt.provider.display_name?.takeIf { it.isNotEmpty() }
    if (staff || providerName != null) {
        GroupDivider()
        if (staff) {
            PersonRow(appt.member.display_name.orEmpty(), "appt-member-link") { onOpenMember(appt.member.id) }
            if (appt.partner_member_id != null) PersonRow(appt.partner_display_name.orEmpty(), "appt-partner-link") { onOpenMember(appt.partner_member_id) }
        }
        providerName?.let { Text(str(K.APPOINTMENTS_WITH, "name" to it), color = c.text) }
    }

    // 3. Package (staff): one block per side.
    val credit = appt.credit?.takeIf { staff }
    if (credit != null) {
        GroupDivider()
        val couples = appt.partner_member_id != null
        CreditBlock(credit.shape(), counselling, appt.member.display_name.takeIf { couples }, "appt-credit", "appt-credit-name")
        appt.partner_credit?.let {
            CreditBlock(it.shape(), counselling, appt.partner_display_name.takeIf { couples }, "appt-partner-credit", "appt-partner-credit-name")
        }
    }

    // 4. Warnings and notes (staff). The provider's access to the branch is off (D499): only a cancel or a hand-off is left.
    val reason = appt.cancel_reason?.takeIf { it.isNotEmpty() }
    if (staff && (appt.provider_access_off == true || appt.outside_branch_hours == true || reason != null)) {
        GroupDivider()
        if (appt.provider_access_off == true) {
            WarningRow(
                str(if (counselling) K.APPOINTMENTS_PROVIDER_ACCESS_OFF_CANCEL else K.APPOINTMENTS_PROVIDER_ACCESS_OFF, "name" to appt.provider.display_name.orEmpty()),
                "appt-provider-off",
            )
        }
        if (appt.outside_branch_hours == true) WarningRow(str(K.APPOINTMENTS_OUTSIDE_HOURS), "appt-outside-hours")
        reason?.let { Text(str(K.APPOINTMENTS_REASON_LINE, "reason" to it), color = c.text, modifier = Modifier.testTag("appt-cancel-reason")) }
    }

    // 5. Errors, then actions.
    GroupDivider()
    extras.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("appt-error")) }
    if (extras.whatsappMissing) Banner(str(K.APPOINTMENTS_WHATSAPP_MISSING), tone = BannerTone.Danger, modifier = Modifier.testTag("whatsapp-missing"))

    for (action in appt.detailActions(viewer, vm.staff)) {
        when (action) {
            DetailAction.Contact -> extras.contact?.let { contact ->
                val label = if (contact.destination.value == "branch") K.APPOINTMENTS_MESSAGE_BRANCH else K.APPOINTMENTS_MESSAGE_TRAINER
                WhatsAppButton(str(label), onClick = { scope.launch { vm.contact() } }, modifier = Modifier.testTag("contact-open"))
            }
            DetailAction.Reminder -> {
                WhatsAppButton(
                    str(K.APPOINTMENTS_REMINDER), onClick = { scope.launch { vm.remind(ctx.lang.name) } },
                    modifier = Modifier.testTag("reminder-open"),
                )
                // Opening WhatsApp shows the prepared text; nothing here knows whether it was sent.
                if (extras.reminderOpened) Text(str(K.APPOINTMENTS_REMINDER_OPENED), color = c.text, modifier = Modifier.testTag("reminder-note"))
            }
            DetailAction.Move -> OmniButton(
                str(K.APPOINTMENTS_MOVE_ACTION), onClick = { onMove(appt.id) }, variant = ButtonVariant.Secondary,
                modifier = Modifier.testTag(MoveMode.Time.openTag),
            )
            DetailAction.Handoff -> OmniButton(
                str(K.HANDOFF_ACTION), onClick = { onHandoff(appt.id) }, variant = ButtonVariant.Secondary,
                modifier = Modifier.testTag(MoveMode.Handoff.openTag),
            )
            DetailAction.Duration -> Unit // the pencil on the time row above

            DetailAction.Cancel -> {
                Spacer(Modifier.height(16.dp)) // the destructive action stands apart from the rest
                OmniButton(
                    str(K.APPOINTMENTS_CANCEL_ACTION), onClick = vm::openCancel, variant = ButtonVariant.Danger,
                    modifier = Modifier.testTag("cancel-open"),
                )
            }
        }
    }
}
