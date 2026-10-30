package dev.omni.pilot.members

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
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
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.appointments.staff.MemberSearch
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.launch

/**
 * The members search. A trainer's list opens on their own trainees with a switch to search everyone. No row is disabled:
 * an inactive member's page opens too (D098 only blocks new bookings). Tags: `members`, `members-all`, plus the
 * `member-*` tags of [MemberSearch].
 */
@Composable
fun MembersScreen(vm: MembersViewModel, role: ActingRole, onOpen: (Member) -> Unit, modifier: Modifier = Modifier) {
    val state by vm.state.collectAsState()
    val scope = rememberCoroutineScope()
    val c = LocalOmniColors.current
    LaunchedEffect(vm) { vm.load() }
    LaunchedEffect(vm) { vm.watch() }

    Screen(title = str(K.MEMBERS_TITLE), modifier = modifier.testTag("members")) {
        if (role == ActingRole.trainer) {
            Row(
                Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp)
                    .toggleable(value = state.all, role = Role.Switch, onValueChange = { on -> scope.launch { vm.setAll(on) } })
                    .testTag("members-all"),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(str(K.MEMBERS_ALL_MEMBERS), color = c.text, modifier = Modifier.weight(1f))
                Switch(
                    checked = state.all,
                    onCheckedChange = null,
                    colors = SwitchDefaults.colors(
                        checkedThumbColor = c.onAccent, checkedTrackColor = c.accent,
                        uncheckedThumbColor = c.text, uncheckedTrackColor = c.surface, uncheckedBorderColor = c.border,
                    ),
                )
            }
        }
        if (state.listed) {
            MemberSearch(
                text = state.text,
                results = state.results,
                searched = state.searched,
                error = state.error,
                onSearch = { text -> scope.launch { vm.search(text) } },
                onPick = onOpen,
                disabledReason = { null },
            )
        }
    }
}
