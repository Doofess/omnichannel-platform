package dev.omni.pilot.members

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Key
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.appointments.AppointmentRow
import dev.omni.pilot.appointments.ColourDot
import dev.omni.pilot.appointments.ColourWindow
import dev.omni.pilot.appointments.colourNameKey
import dev.omni.pilot.calendar.dateText
import dev.omni.pilot.calendar.groupByDay
import dev.omni.pilot.calendar.longDate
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
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.formatPhone
import dev.omni.pilot.ui.pressable
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.LocalDate
import kotlinx.coroutines.launch

/**
 * A member's page (port of `MemberPage.tsx`). Sections, top to bottom: state, membership (client number and the manager's buttons, see [MembershipSection]), packages, trainer (and consultant), partner,
 * standing times (only when [MemberGates.canStand]), upcoming appointments, then Book. A failed read shows [Banner]
 * `member-error` with Retry (`member-retry`); the sections of the last good read stay below it, and a first read that
 * failed shows the banner alone. Every window the page opens (add and extend package, change trainer, change consultant,
 * unlink, stop a series) is shown by [PackageWindows]. [onLink] opens the link screen;
 * [onStanding] opens the series form for a series id (null: a new series).
 * Tags: `member-page`, `member-error`, `member-retry`, `section-state`, `member-phone`, `member-inactive`,
 * `member-expires`, the purchases (see [PurchasesSummary]), `section-trainer`, `member-trainer`, `reassign-open`, `member-consultant`, `consultant-open`,
 * `section-partner`, `member-partner`, `member-no-partner`, `partner-need-trainer`, `partner-link`, `partner-unlink`,
 * `section-standing` (see [StandingSection]), `section-upcoming`, `upcoming-day-<date>`, `upcoming-empty`,
 * `appt-row-<id>`, `member-book`, and for a trainer the private colours (D469): `member-trainee-colour`, `member-couple-colour`, each with `-dot` and `-hint`.
 */
@Composable
fun MemberPageScreen(
    vm: MemberPageViewModel,
    onOpenAppointment: (String) -> Unit,
    onOpenMember: (String) -> Unit,
    onBook: () -> Unit,
    modifier: Modifier = Modifier,
    onLink: () -> Unit = {},
    onStanding: (String?) -> Unit = {},
    onPurchases: () -> Unit = {},
) {
    val state by vm.state.collectAsState()
    val ctx = LocalStrings.current
    LaunchedEffect(vm) { vm.load() }
    LaunchedEffect(vm) { vm.watch() }
    LaunchedEffect(vm) { vm.purchases.load() }
    LaunchedEffect(vm) { vm.purchases.watch() }

    val scope = rememberCoroutineScope()
    Screen(title = str(K.MEMBERS_TITLE), icon = AppIcons.User, modifier = modifier.testTag("member-page"), clearNote = true) {
        val error = state.error
        val member = state.member
        val gates = state.gates
        if (error != null) {
            // A failed read after a good one keeps the sections below; the banner offers another try.
            Banner(resolveError(error, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("member-error"))
            OmniButton(str(K.COMMON_RETRY), onClick = { scope.launch { vm.reload() } }, modifier = Modifier.testTag("member-retry"))
        }
        if (member != null && gates != null) {
            StateSection(member, gates, onNames = vm::openNames)
            MembershipSection(member, gates, onActivity = vm::openActivity, onExpiry = vm::openMembershipExpiry, onClientNumber = vm::openClientNumber)
            PackagesSection(
                member, state.packages, gates,
                onAdd = { kind -> scope.launch { vm.openAddPackage(kind) } },
                onExtend = vm::openExtendExpiry,
            )
            PurchasesSummary(vm.purchases, vm.purchases.powers, onOpen = onPurchases)
            if (gates.canGiveFree || gates.canAskFree) {
                OmniButton(
                    str(if (gates.canGiveFree) K.FREE_GIVE else K.FREE_ASK), onClick = vm::openFreeWorkout, variant = ButtonVariant.Secondary,
                    modifier = Modifier.testTag(if (gates.canGiveFree) "member-free-give" else "member-free-ask"),
                )
            }
            TrainerSection(member, gates, onReassign = { scope.launch { vm.openReassign() } }, onConsultant = { scope.launch { vm.openConsultant() } })
            TraineeColourRow(member, onOpen = vm::openTraineeColour)
            PartnerSection(member, gates, onOpenMember, onLink, onUnlink = vm::openUnlink, onCoupleColour = vm::openCoupleColour)
            state.standing?.let { StandingSection(member, it, onEdit = onStanding, onStop = vm::openStop) }
            AccountSection(gates, onRevoke = vm::openRevokeSessions, onRecover = vm::openRecovery)
            UpcomingSection(state.upcoming, onOpenAppointment)
            if (gates.canBook) {
                OmniButton(str(K.APPOINTMENTS_BOOK_ACTION), onClick = onBook, modifier = Modifier.testTag("member-book"))
            }
        }
        // Outside the branches above: a refresh that fails must not tear down an open window or what was typed in it.
        PackageWindows(vm)
        ColourWindows(vm, state.member)
    }
}

/** The trainer's private colour windows (D469): one for the trainee, one for the couple. Not a package window, so they have their own flags. */
@Composable
private fun ColourWindows(vm: MemberPageViewModel, member: Member?) {
    val traineeOpen by vm.traineeColourOpen.collectAsState()
    val coupleOpen by vm.coupleColourOpen.collectAsState()
    val trainee = member?.trainee_colour
    if (traineeOpen && member != null && trainee != null) {
        ColourWindow(
            title = str(K.COLOUR_TRAINEE_SHEET_TITLE, "name" to member.display_name),
            selected = trainee.key, inherited = null,
            onPick = { vm.pickTraineeColour(it) }, onDismiss = vm::closeTraineeColour,
            defaultLabel = str(K.COLOUR_TRAINEE_DEFAULT),
        )
    }
    val couple = member?.couple_colour
    val partner = member?.partner
    if (coupleOpen && member != null && couple != null && partner != null) {
        ColourWindow(
            title = str(K.COLOUR_COUPLE_SHEET_TITLE, "name" to member.display_name, "partner" to partner.display_name),
            selected = couple.key, inherited = null,
            onPick = { vm.pickCoupleColour(it) }, onDismiss = vm::closeCoupleColour,
            defaultLabel = str(K.COLOUR_TRAINEE_DEFAULT),
        )
    }
}

/** One private-colour row: a dot (none for "by session type"), the label, the colour's name, and the muted hint below. Tags `<tag>`, `<tag>-dot`, `<tag>-hint`. */
@Composable
private fun ColourRow(tag: String, label: String, key: Key?, onOpen: () -> Unit) {
    val c = LocalOmniColors.current
    val name = if (key != null) str(colourNameKey(key)) else str(K.COLOUR_TRAINEE_DEFAULT)
    val description = str(K.COMMON_LABEL_VALUE, "label" to label, "value" to name)
    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp)
                .clickable(role = Role.Button, onClick = onOpen)
                .semantics(mergeDescendants = true) { contentDescription = description }
                .testTag(tag),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (key != null) ColourDot(key, "$tag-dot")
            Text(label, color = c.text)
            Text(name, color = c.muted)
        }
        MutedText(str(K.COLOUR_TRAINEE_HINT), Modifier.testTag("$tag-hint"))
    }
}

/** Only the member's current trainer, acting as trainer, gets `trainee_colour` from the server; no other role sees the row. */
@Composable
private fun TraineeColourRow(member: Member, onOpen: () -> Unit) {
    val colour = member.trainee_colour ?: return
    ColourRow("member-trainee-colour", str(K.COLOUR_TRAINEE_ROW), colour.key, onOpen)
}

@Composable
private fun StateSection(member: Member, gates: MemberGates, onNames: () -> Unit) {
    val c = LocalOmniColors.current
    Column(Modifier.fillMaxWidth().testTag("section-state"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                member.display_name, color = c.text, style = MaterialTheme.typography.headlineSmall,
                modifier = Modifier.weight(1f).semantics { heading() }.testTag("member-name"),
            )
            if (gates.canEditNames) EditButton(str(K.DETAILS_EDIT), onClick = onNames, modifier = Modifier.testTag("member-edit-names"))
        }
        Text(
            formatPhone(member.phone_e164), color = c.text,
            style = MaterialTheme.typography.bodyMedium.merge(TextStyle(textDirection = TextDirection.Ltr)),
            modifier = Modifier.testTag("member-phone"),
        )
        MemberFacts(member)
        StatusBadge(member)
        member.membership_expires_on?.let { iso ->
            val date = runCatching { LocalDate.parse(iso) }.getOrNull()
            if (date != null) MutedText(about(member, K.MEMBER_EXPIRES, "date" to longDate(date)), Modifier.testTag("member-expires"))
        }
    }
}

/**
 * A pill sized to its text: success colour for an active member, danger for an inactive one; tinted so it reads in both themes.
 * It reads in the member's own form of address. [tag] replaces the page's `member-active` / `member-inactive` tags.
 */
@Composable
internal fun StatusBadge(member: Member, tag: String? = null) {
    val c = LocalOmniColors.current
    val color = if (member.active) c.success else c.danger
    val shape = RoundedCornerShape(50)
    Text(
        about(member, if (member.active) K.MEMBER_BADGE_ACTIVE else K.MEMBER_BADGE_INACTIVE),
        color = color,
        style = MaterialTheme.typography.labelMedium,
        modifier = Modifier
            .padding(top = 4.dp)
            .background(color.copy(alpha = 0.1f), shape)
            .border(1.dp, color, shape)
            .padding(horizontal = 10.dp, vertical = 2.dp)
            .testTag(tag ?: if (member.active) "member-active" else "member-inactive"),
    )
}

/** Sign out of all devices and the number change (P1): one quiet section of two buttons, only for the permissions held. Tags: `section-account`, `member-revoke-sessions`, `member-recover`. */
@Composable
private fun AccountSection(gates: MemberGates, onRevoke: () -> Unit, onRecover: () -> Unit) {
    if (!gates.canRevokeSessions && !gates.canRecover) return
    Column(Modifier.fillMaxWidth().testTag("section-account"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (gates.canRecover) {
            OmniButton(str(K.RECOVERY_ACTION), onClick = onRecover, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("member-recover"))
        }
        if (gates.canRevokeSessions) {
            OmniButton(str(K.SESSIONS_REVOKE), onClick = onRevoke, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("member-revoke-sessions"))
        }
    }
}

@Composable
private fun TrainerSection(member: Member, gates: MemberGates, onReassign: () -> Unit, onConsultant: () -> Unit) {
    val c = LocalOmniColors.current
    Column(Modifier.fillMaxWidth().testTag("section-trainer"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val trainer = member.assigned_trainer
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                if (trainer != null) about(member, K.MEMBER_TRAINER, "name" to trainer.display_name) else about(member, K.MEMBER_NO_TRAINER),
                color = c.text, modifier = Modifier.weight(1f).testTag("member-trainer"),
            )
            if (gates.canReassign) EditButton(str(K.REASSIGN_ACTION), onClick = onReassign, modifier = Modifier.testTag("reassign-open"))
        }
        if (gates.canSeeConsultant) {
            val consultant = member.assigned_consultant
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (consultant != null) about(member, K.MEMBER_CONSULTANT, "name" to consultant.display_name) else about(member, K.MEMBER_NO_CONSULTANT),
                    color = c.text, modifier = Modifier.weight(1f).testTag("member-consultant"),
                )
                if (gates.canChangeConsultant) EditButton(str(K.CONSULTANT_ACTION), onClick = onConsultant, modifier = Modifier.testTag("consultant-open"))
            }
        }
    }
}

@Composable
private fun PartnerSection(
    member: Member,
    gates: MemberGates,
    onOpenMember: (String) -> Unit,
    onLink: () -> Unit,
    onUnlink: () -> Unit,
    onCoupleColour: () -> Unit,
) {
    val c = LocalOmniColors.current
    val partner = member.partner
    Column(Modifier.fillMaxWidth().testTag("section-partner"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (partner != null) {
            Column(
                Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp)
                    .pressable({ onOpenMember(partner.member_id) })
                    .semantics(mergeDescendants = true) {}
                    .testTag("member-partner"),
                verticalArrangement = Arrangement.Center,
            ) {
                Text(about(member, K.MEMBER_PARTNER, "name" to partner.display_name), color = c.text)
            }
            val couple = member.couple_colour
            if (couple != null && member.couple_id != null) {
                ColourRow("member-couple-colour", str(K.COLOUR_COUPLE_ROW), couple.key, onCoupleColour)
            }
        } else {
            Text(about(member, K.MEMBER_NO_PARTNER), color = c.text, modifier = Modifier.testTag("member-no-partner"))
        }
        if (gates.canLink && partner == null) {
            if (member.assigned_trainer != null) {
                OmniButton(str(K.PARTNER_LINK), onClick = onLink, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("partner-link"))
            } else {
                MutedText(about(member, K.PARTNER_NEED_TRAINER), Modifier.testTag("partner-need-trainer"))
            }
        }
        if (gates.canUnlink && partner != null) {
            OmniButton(str(K.UNLINK_ACTION), onClick = onUnlink, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("partner-unlink"))
        }
    }
}

@Composable
private fun UpcomingSection(upcoming: List<dev.omni.pilot.api.model.Appointment>?, onOpen: (String) -> Unit) {
    val c = LocalOmniColors.current
    Column(Modifier.fillMaxWidth().testTag("section-upcoming"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            str(K.MEMBER_UPCOMING), color = c.text, style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.semantics { heading() },
        )
        if (upcoming != null && upcoming.isEmpty()) {
            MutedText(str(K.APPOINTMENTS_EMPTY_UPCOMING), Modifier.testTag("upcoming-empty"))
        }
        for (group in groupByDay(upcoming.orEmpty())) {
            Text(
                dateText(group.day), color = c.text, style = MaterialTheme.typography.titleSmall,
                modifier = Modifier.padding(top = 8.dp).semantics { heading() }.testTag("upcoming-day-${group.day}"),
            )
            for (appt in group.items) {
                // The viewer is the member, so each row names the provider, not the member (Expo F10).
                AppointmentRow(appt, ActingRole.member, onClick = { onOpen(appt.id) })
            }
        }
    }
}
