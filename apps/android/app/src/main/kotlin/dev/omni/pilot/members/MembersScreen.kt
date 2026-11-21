package dev.omni.pilot.members

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.appointments.staff.MemberSearchField
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.LazyScreen
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.AppIcons
import kotlinx.coroutines.launch

/**
 * The members search. A trainer's list opens on their own trainees with a switch to search everyone. No row is disabled:
 * an inactive member's page opens too (D098 only blocks new bookings). Every staff role gets Register; roles with
 * `members.activity` also get the inactive-only switch (plan 38). Tags: `members`, `members-all`, `members-register`,
 * `members-inactive`, `members-refreshing` (the kept list's polite live line, D470), plus the `member-*` tags of the member search (`member-search`, `member-<id>`, `member-error`, `member-none`), `members-list`, `members-more`.
 */
@Composable
fun MembersScreen(vm: MembersViewModel, role: ActingRole, onOpen: (Member) -> Unit, modifier: Modifier = Modifier) {
    val state by vm.state.collectAsState()
    val register by vm.register.collectAsState()
    val photos by vm.photos.collectAsState()
    val scope = rememberCoroutineScope()
    LaunchedEffect(vm) { vm.load() }
    LaunchedEffect(vm) { vm.watch() }

    // The fixed reason of "activate now" is the catalog text in the language on screen when the window opens.
    val activationReason = str(K.MEMBER_ADMIN_ACTIVATED_ON_REGISTER)

    // Items in a fixed order: register, switches, search, error, none, then the rows and load more. Rows keep the
    // booking search's bordered surfaces, 8 dp apart.
    LazyScreen(title = str(K.MEMBERS_TITLE), icon = AppIcons.Users, spacing = 8.dp, listTag = "members-list", modifier = modifier.testTag("members")) {
        // Register is for the D466 roles (members.register): receptionists and managers, not trainers or consultants.
        if (vm.mayRegister) {
            item(key = "register") {
                OmniButton(str(K.MEMBER_ADMIN_REGISTER), onClick = { vm.openRegister { activationReason } }, modifier = Modifier.testTag("members-register"), icon = AppIcons.Plus)
            }
        }
        if (role == ActingRole.trainer) {
            item(key = "switch-all") { SwitchRow(str(K.MEMBERS_ALL_MEMBERS), state.all, "members-all") { on -> scope.launch { vm.setAll(on) } } }
        }
        if (vm.mayFilterInactive) {
            item(key = "switch-inactive") { SwitchRow(str(K.MEMBERS_INACTIVE_ONLY), state.inactiveOnly, "members-inactive") { on -> scope.launch { vm.setInactiveOnly(on) } } }
        }
        if (state.listed) {
            item(key = "search") { MemberSearchField(state.text, onSearch = { text -> scope.launch { vm.search(text) } }) }
            state.error?.let { err ->
                item(key = "error") { Banner(resolveError(err, LocalStrings.current), tone = BannerTone.Danger, modifier = Modifier.testTag("member-error")) }
            }
            if (state.searched && state.error == null && state.results.isEmpty()) {
                item(key = "none") { MutedText(str(K.APPOINTMENTS_NO_MEMBERS), Modifier.testTag("member-none")) }
            }
            // The slot keeps its height whether or not the line shows, so the rows never jump when the answer lands.
            item(key = "status") {
                Row(Modifier.heightIn(min = 24.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (state.refreshing) {
                        Row(
                            Modifier.testTag("members-refreshing").semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp)
                            MutedText(str(K.MEMBERS_REFRESHING))
                        }
                    }
                }
            }
            items(state.results, key = { it.id }) { m ->
                MemberCard(m, photos[m.id], onClick = { onOpen(m) }, onPhotoExpired = vm::photoExpired)
            }
            if (state.nextCursor != null) {
                item(key = "more") {
                    OmniButton(
                        str(K.APPOINTMENTS_LOAD_MORE),
                        onClick = { scope.launch { vm.loadMore() } },
                        variant = ButtonVariant.Secondary,
                        busy = state.loadingMore,
                        modifier = Modifier.testTag("members-more"),
                    )
                }
            }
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
