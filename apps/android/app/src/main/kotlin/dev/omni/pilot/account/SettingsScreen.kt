package dev.omni.pilot.account

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import dev.omni.pilot.appointments.detail.LocalExternalLinks
import dev.omni.pilot.appointments.detail.openOrNote
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.gate.resolveActingRole
import dev.omni.pilot.home.displayNameFor
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.staff.isStaff
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.LegalLinks
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniCard
import dev.omni.pilot.ui.RoleLine
import dev.omni.pilot.ui.roleIcon
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.formatPhone
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.theme.LocalOmniColors
import dev.omni.pilot.ui.theme.ThemePreference
import dev.omni.pilot.upload.CropScreen
import dev.omni.pilot.upload.cropShape
import kotlinx.coroutines.launch

/** The Branch row of Settings: the branch in use ([name], null when it has none) and [onSwitch], which opens the chooser. */
data class SettingsBranch(val name: String?, val onSwitch: () -> Unit)

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun <T> ChipRow(label: String, options: List<Triple<String, String, T>>, selected: T?, icons: Map<String, ImageVector> = emptyMap(), iconSize: Dp = FilterChipDefaults.IconSize, onPick: (T) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        MutedText(label)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val c = LocalOmniColors.current
            for ((tag, text, value) in options) {
                FilterChip(
                    selected = value == selected,
                    onClick = { onPick(value) },
                    label = { Text(text, style = MaterialTheme.typography.bodyLarge) },
                    modifier = Modifier.heightIn(min = 48.dp).testTag(tag),
                    leadingIcon = icons[tag]?.let { icon ->
                        {
                            // Decorative: the chip's text names the choice. Drawn in the label colour, so `onAccent` when selected.
                            Icon(icon, contentDescription = null, modifier = Modifier.size(iconSize).testTag("$tag-icon"))
                        }
                    },
                    colors = FilterChipDefaults.filterChipColors(
                        labelColor = c.text,
                        iconColor = c.text,
                        selectedLeadingIconColor = c.onAccent,
                        selectedContainerColor = c.accent,
                        selectedLabelColor = c.onAccent,
                    ),
                )
            }
        }
    }
}

/** A section's heading, a heading for TalkBack. */
@Composable
internal fun SectionHeading(text: String, tag: String) {
    Text(
        text,
        color = LocalOmniColors.current.text,
        style = MaterialTheme.typography.titleMedium,
        fontWeight = FontWeight.Bold,
        modifier = Modifier.testTag(tag).semantics { heading() },
    )
}

/**
 * The last tab: the account card (the person's name by acting role, a member's own name included, the acting role for a holder of a staff role, phone, form of address, role switch),
 * the display choices, the appointment colours and sign out, on one scrolling screen (D425, D426). [roles] is what the
 * account holds at [branchId], the pilot branch.
 */
@Composable
fun SettingsScreen(
    vm: AccountViewModel,
    colours: AppointmentColoursViewModel,
    me: Me,
    roles: List<ActingRole>,
    branchId: String,
    modifier: Modifier = Modifier,
    /** The member's own photo (null: none offered). Shown only while the acting role is member. */
    photo: MyPhotoModel? = null,
    /** Opens the person's own card in the card editor (owner mode); null hides the button. Gets the person's staff id. */
    onOpenCard: ((staffId: String) -> Unit)? = null,
    /** The branch in use and the way to the chooser; null when the person is listed at one branch only. */
    branch: SettingsBranch? = null,
) {
    val state by vm.state.collectAsState()
    val theme by vm.theme.collectAsState(ThemePreference.system)
    val storedRole by vm.role.collectAsState(null)
    val ctx = LocalStrings.current
    val c = LocalOmniColors.current
    val scope = rememberCoroutineScope()
    val acting = resolveActingRole(roles, storedRole)
    val name = displayNameFor(me, branchId, acting)

    val photoState = photo?.let { it.state.collectAsState().value }
    val cropping = photoState?.cropping
    Box(modifier.fillMaxSize()) {
    Screen(title = str(K.SETTINGS_TITLE), icon = AppIcons.GearSix, modifier = if (cropping != null) Modifier.clearAndSetSemantics {} else Modifier) {
        state.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("error")) }
        OmniCard(onClick = null, modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (name != null) {
                    Text(name, color = c.text, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, modifier = Modifier.testTag("account-name"))
                }
                if (acting != null && roles.any { it.isStaff() }) {
                    RoleLine(listOf(acting.wire to str(roleKey(acting))), c.muted, MaterialTheme.typography.bodyMedium, Modifier.testTag("account-role"))
                }
                me.verified_phone_e164?.let { phone ->
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        MutedText(str(K.ACCOUNT_PHONE))
                        Text(isolate(formatPhone(phone)), color = c.text, modifier = Modifier.testTag("phone"))
                    }
                }
                if (roles.size > 1) {
                    ChipRow(
                        str(K.ACCOUNT_ROLES_LABEL),
                        roles.map { Triple("role-${it.wire}", str(roleKey(it)), it) },
                        acting,
                        // A role's icon before its word; the member has none. 20 dp in a chip that is 48 dp tall.
                        icons = roles.mapNotNull { r -> roleIcon(r.wire)?.let { "role-${r.wire}" to it } }.toMap(),
                        iconSize = 20.dp,
                    ) { scope.launch { vm.setRole(it) } }
                }
            }
        }
        if (branch != null) {
            OmniCard(onClick = null, modifier = Modifier.fillMaxWidth()) {
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    MutedText(str(K.BRANCH_TITLE))
                    if (!branch.name.isNullOrBlank()) {
                        Text(branch.name, color = c.text, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, modifier = Modifier.testTag("settings-branch-name"))
                    }
                    OmniButton(str(K.SETTINGS_SWITCH_BRANCH), onClick = branch.onSwitch, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("settings-switch-branch"))
                }
            }
        }
        val details = me.details
        if (details != null) {
            val staffId = me.branches.firstOrNull { it.branch_id == branchId }?.staff_id
            MyDetailsSection(
                vm = vm,
                details = details,
                photo = if (photo != null && acting == ActingRole.member) photo else null,
                cardStaffId = if (acting != null && acting.isStaff()) staffId else null,
                onOpenCard = onOpenCard,
                displayName = name.orEmpty(),
            )
        }
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            SectionHeading(str(K.SETTINGS_DISPLAY), "settings-display")
            ChipRow(
                str(K.ACCOUNT_THEME_LABEL),
                listOf(
                    Triple("theme-light", str(K.ACCOUNT_THEME_LIGHT), ThemePreference.light),
                    Triple("theme-dark", str(K.ACCOUNT_THEME_DARK), ThemePreference.dark),
                    Triple("theme-system", str(K.ACCOUNT_THEME_SYSTEM), ThemePreference.system),
                ),
                theme,
                icons = mapOf(
                    "theme-light" to AppIcons.Sun,
                    "theme-dark" to AppIcons.Moon,
                    "theme-system" to AppIcons.DeviceMobile,
                ),
            ) { scope.launch { vm.setTheme(it) } }
            ChipRow(
                str(K.ACCOUNT_LANGUAGE_LABEL),
                listOf(
                    Triple("lang-he", str(K.ACCOUNT_LANGUAGE_HE), Lang.he),
                    Triple("lang-en", str(K.ACCOUNT_LANGUAGE_EN), Lang.en),
                ),
                if (me.language == dev.omni.pilot.api.model.Language.he) Lang.he else Lang.en,
            ) { scope.launch { vm.setLanguage(it) } }
        }
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            SectionHeading(str(K.COLOURS_TITLE), "settings-colours")
            AppointmentColoursSection(colours)
        }
        val links = LocalExternalLinks.current
        OmniButton(str(K.LEGAL_PRIVACY), onClick = { links.openOrNote(LegalLinks.PRIVACY) }, variant = ButtonVariant.Quiet, modifier = Modifier.testTag("settings-privacy"))
        OmniButton(str(K.LEGAL_TERMS), onClick = { links.openOrNote(LegalLinks.TERMS) }, variant = ButtonVariant.Quiet, modifier = Modifier.testTag("settings-terms"))
        OmniButton(
            str(K.ACCOUNT_SIGN_OUT),
            onClick = { vm.signOut() },
            variant = ButtonVariant.Secondary,
            modifier = Modifier.testTag("sign-out"),
        )
    }
    if (cropping != null && photo != null) {
        CropScreen(
            image = cropping.image,
            shape = cropping.purpose.cropShape,
            onApply = { photo.cropApplied(it) },
            onSkip = { photo.cropApplied(null) },
            onBack = photo::cropCancelled,
        )
    }
    }
}

internal fun roleKey(role: ActingRole): String = when (role) {
    ActingRole.member -> K.ACCOUNT_ROLE_MEMBER
    ActingRole.trainer -> K.ACCOUNT_ROLE_TRAINER
    ActingRole.consultant -> K.ACCOUNT_ROLE_CONSULTANT
    ActingRole.receptionist -> K.ACCOUNT_ROLE_RECEPTIONIST
    ActingRole.manager -> K.ACCOUNT_ROLE_MANAGER
    ActingRole.vice_manager -> K.ACCOUNT_ROLE_VICE_MANAGER
    ActingRole.fitness_manager -> K.ACCOUNT_ROLE_FITNESS_MANAGER
    ActingRole.area_manager -> K.ACCOUNT_ROLE_AREA_MANAGER
    ActingRole.chain_admin -> K.ACCOUNT_ROLE_CHAIN_ADMIN
}
