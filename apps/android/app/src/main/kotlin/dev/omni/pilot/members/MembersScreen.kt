package dev.omni.pilot.members

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.appointments.staff.MemberSearch
import dev.omni.pilot.staff.isStaff
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.TitleIcons
import kotlinx.coroutines.launch

/**
 * The members search. A trainer's list opens on their own trainees with a switch to search everyone. No row is disabled:
 * an inactive member's page opens too (D098 only blocks new bookings). Every staff role gets Register; roles with
 * `members.activity` also get the inactive-only switch (plan 38). Tags: `members`, `members-all`, `members-register`,
 * `members-inactive`, plus the `member-*` tags of [MemberSearch].
 */
@Composable
fun MembersScreen(vm: MembersViewModel, role: ActingRole, onOpen: (Member) -> Unit, modifier: Modifier = Modifier) {
    val state by vm.state.collectAsState()
    val register by vm.register.collectAsState()
    val scope = rememberCoroutineScope()
    LaunchedEffect(vm) { vm.load() }
    LaunchedEffect(vm) { vm.watch() }

    // The fixed reason of "activate now" is the catalog text in the language on screen when the window opens.
    val activationReason = str(K.MEMBER_ADMIN_ACTIVATED_ON_REGISTER)

    Screen(title = str(K.MEMBERS_TITLE), icon = TitleIcons.Group, modifier = modifier.testTag("members")) {
        // Register is for every staff role, a trainer with no own card included.
        if (role.isStaff()) {
            OmniButton(str(K.MEMBER_ADMIN_REGISTER), onClick = { vm.openRegister { activationReason } }, modifier = Modifier.testTag("members-register"), icon = Icons.Filled.Add)
        }
        if (role == ActingRole.trainer) {
            SwitchRow(str(K.MEMBERS_ALL_MEMBERS), state.all, "members-all") { on -> scope.launch { vm.setAll(on) } }
        }
        if (vm.mayFilterInactive) {
            SwitchRow(str(K.MEMBERS_INACTIVE_ONLY), state.inactiveOnly, "members-inactive") { on -> scope.launch { vm.setInactiveOnly(on) } }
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

    register?.let { model ->
        val opened by model.open.collectAsState()
        val closed by model.closed.collectAsState()
        // A registered (or already registered) member opens their page; a registration that cannot be read just closes.
        LaunchedEffect(opened) {
            opened?.let {
                onOpen(it)
                vm.closeRegister()
            }
        }
        LaunchedEffect(closed) { if (closed) vm.closeRegister() }
        RegisterMemberDialog(model, onDismiss = vm::closeRegister)
    }
}
