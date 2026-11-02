package dev.omni.pilot.account

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.gate.resolveActingRole
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.formFor
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.theme.LocalOmniColors
import dev.omni.pilot.ui.theme.ThemePreference
import kotlinx.coroutines.launch

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun <T> ChipRow(label: String, options: List<Triple<String, String, T>>, selected: T?, onPick: (T) -> Unit) {
    MutedText(label)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val c = LocalOmniColors.current
        for ((tag, text, value) in options) {
            FilterChip(
                selected = value == selected,
                onClick = { onPick(value) },
                label = { Text(text, style = MaterialTheme.typography.bodyLarge) },
                modifier = Modifier.heightIn(min = 48.dp).testTag(tag),
                colors = FilterChipDefaults.filterChipColors(
                    labelColor = c.text,
                    selectedContainerColor = c.accent,
                    selectedLabelColor = c.onAccent,
                ),
            )
        }
    }
}

/** Mirrors `apps/mobile/src/app/(tabs)/account.tsx`. [roles] is what the account holds at the pilot branch. */
@Composable
fun AccountScreen(vm: AccountViewModel, me: Me, roles: List<ActingRole>, onColours: () -> Unit, modifier: Modifier = Modifier) {
    val state by vm.state.collectAsState()
    val theme by vm.theme.collectAsState(ThemePreference.system)
    val storedRole by vm.role.collectAsState(null)
    val ctx = LocalStrings.current
    val scope = rememberCoroutineScope()

    Screen(title = str(K.ACCOUNT_TITLE), modifier = modifier) {
        me.verified_phone_e164?.let { phone ->
            MutedText(str(K.ACCOUNT_PHONE))
            Text(isolate(phone), color = LocalOmniColors.current.text, modifier = Modifier.testTag("phone"))
        }
        state.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("error")) }
        ChipRow(
            str(K.ACCOUNT_THEME_LABEL),
            listOf(
                Triple("theme-light", str(K.ACCOUNT_THEME_LIGHT), ThemePreference.light),
                Triple("theme-dark", str(K.ACCOUNT_THEME_DARK), ThemePreference.dark),
                Triple("theme-system", str(K.ACCOUNT_THEME_SYSTEM), ThemePreference.system),
            ),
            theme,
        ) { scope.launch { vm.setTheme(it) } }
        ChipRow(
            str(K.ACCOUNT_LANGUAGE_LABEL),
            listOf(
                Triple("lang-he", str(K.ACCOUNT_LANGUAGE_HE), Lang.he),
                Triple("lang-en", str(K.ACCOUNT_LANGUAGE_EN), Lang.en),
            ),
            if (me.language == dev.omni.pilot.api.model.Language.he) Lang.he else Lang.en,
        ) { scope.launch { vm.setLanguage(it) } }
        ChipRow(
            str(K.ACCOUNT_FORM_LABEL),
            listOf(
                Triple("form-masculine", str(K.ACCOUNT_FORM_MASCULINE), Form.masculine),
                Triple("form-feminine", str(K.ACCOUNT_FORM_FEMININE), Form.feminine),
                Triple("form-neutral", str(K.ACCOUNT_FORM_PREFER_NOT_TO_SAY), Form.slash),
            ),
            formFor(me.form_of_address?.name),
        ) { scope.launch { vm.setForm(it) } }
        if (roles.size > 1) {
            ChipRow(
                str(K.ACCOUNT_ROLES_LABEL),
                roles.map { Triple("role-${it.wire}", str(roleKey(it)), it) },
                resolveActingRole(roles, storedRole),
            ) { scope.launch { vm.setRole(it) } }
        }
        OmniButton(
            str(K.COLOURS_TITLE),
            onClick = onColours,
            variant = ButtonVariant.Secondary,
            modifier = Modifier.testTag("colours-link"),
        )
        OmniButton(
            str(K.ACCOUNT_SIGN_OUT),
            onClick = { vm.signOut() },
            variant = ButtonVariant.Secondary,
            modifier = Modifier.testTag("sign-out"),
        )
    }
}

private fun roleKey(role: ActingRole): String = when (role) {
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
