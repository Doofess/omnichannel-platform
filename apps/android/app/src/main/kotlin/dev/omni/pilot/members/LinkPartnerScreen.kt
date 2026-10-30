package dev.omni.pilot.members

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.appointments.staff.MemberSearch
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.strings.formFor
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.launch

/** Copy about [member] uses the member's own form of address (D149, D152). */
@Composable
private fun about(member: Member, key: String): String = Strings.tAbout(formFor(member.form_of_address), key, LocalStrings.current)

/**
 * Link this member with a partner (port of `LinkPartner.tsx`, a full screen, D277). The search is narrowed to the member's
 * own trainer; the member, members already in a couple and inactive members are listed but cannot be picked, and say why.
 * A pick opens the confirm window; confirming sends a link request that both members must answer. [onDone] leaves the
 * screen once the request is sent.
 * Tags: `link-screen`, `link-load-error`, `link-need-trainer`, `link-dialog`, `link-error`, `link-summary`, `link-window`,
 * `link-confirm`, plus the `member-*` tags of [MemberSearch].
 */
@Composable
fun LinkPartnerScreen(vm: LinkPartnerViewModel, onDone: () -> Unit, modifier: Modifier = Modifier) {
    val state by vm.state.collectAsState()
    val ctx = LocalStrings.current
    val c = LocalOmniColors.current
    val scope = rememberCoroutineScope()
    val done by vm.done.collectAsState()
    LaunchedEffect(vm) { vm.load() }
    LaunchedEffect(done) { if (done) onDone() }
    // Leaving mid-send would not lose the request (it runs on the app scope), but the screen stays until it is answered.
    BackHandler(enabled = state.busy) {}

    Screen(title = str(K.PARTNER_LINK), modifier = modifier.testTag("link-screen")) {
        val member = state.member
        val error = state.error
        if (error != null) {
            Banner(resolveError(error, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("link-load-error"))
        } else if (member != null) {
            Text(
                member.display_name, color = c.text, style = MaterialTheme.typography.headlineSmall,
                modifier = Modifier.semantics { heading() },
            )
            if (member.assigned_trainer == null) {
                Text(about(member, K.PARTNER_NEED_TRAINER), color = c.text, modifier = Modifier.testTag("link-need-trainer"))
            } else {
                Text(str(K.PARTNER_CHOOSE), color = c.text)
                MutedText(str(K.PARTNER_SAME_TRAINER))
                MemberSearch(
                    text = state.text,
                    results = state.results,
                    searched = state.searched,
                    error = state.searchError,
                    onSearch = { text -> scope.launch { vm.search(text) } },
                    onPick = vm::pick,
                    disabledReason = { m ->
                        when {
                            m.id == member.id -> about(m, K.PARTNER_SELF)
                            m.couple_id != null -> about(m, K.PARTNER_LINKED)
                            !m.active -> str(K.APPOINTMENTS_MEMBER_INACTIVE)
                            else -> null
                        }
                    },
                    selectedId = state.picked?.id,
                )
            }
        }
        val picked = state.picked
        if (member != null && picked != null) {
            OmniDialog(title = str(K.PARTNER_LINK), onDismiss = vm::dismiss, dismissEnabled = !state.busy, testTag = "link-dialog") {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    state.windowError?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("link-error")) }
                    Text(
                        str(K.PARTNER_SUMMARY, "a" to member.display_name, "b" to picked.display_name), color = c.text,
                        modifier = Modifier.testTag("link-summary"),
                    )
                    Text(str(K.PARTNER_WINDOW), color = c.text, modifier = Modifier.testTag("link-window"))
                    OmniButton(
                        str(K.PARTNER_CONFIRM),
                        onClick = vm::submit,
                        busy = state.busy, modifier = Modifier.testTag("link-confirm"),
                    )
                }
            }
        }
    }
}
