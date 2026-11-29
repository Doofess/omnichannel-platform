package dev.omni.pilot.branch

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.ChainLogo
import dev.omni.pilot.ui.EditButton
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.AppIcons
import kotlinx.coroutines.launch

/**
 * The signed-in Branch tab (plan 37 Task 7): the branch page with the team list in its slot, and the branch's name, address,
 * badge and, for an editor ([edit]), the round pencil in its title bar (D540, D541); a team row calls [onOpenCard] with the
 * staff id. It reads [branch] and [team] when it opens. A gallery tap opens the picture popup over the
 * tab, from local state. Tag `branch-tab`.
 */
@Composable
fun BranchTabScreen(
    branch: BranchModel,
    team: TeamModel,
    lang: Lang,
    today: java.time.LocalDate,
    images: RemoteImages,
    links: ExternalLinks,
    onOpenCard: (staffId: String) -> Unit,
    edit: BranchEditActions? = null,
) {
    val state by branch.state.collectAsState()
    val teamState by team.state.collectAsState()
    val scope = rememberCoroutineScope()
    var gallery by remember { mutableStateOf<Int?>(null) }
    LaunchedEffect(branch) { branch.load() }
    LaunchedEffect(team) { team.load() }
    Box(Modifier.fillMaxSize().testTag("branch-tab")) {
        // While the popup is open the page behind it is out of the accessibility tree, so TalkBack lands on the popup.
        // The bar is the page's heading (S36): the branch's name over its address, the chain's badge and, for an editor, the
        // pencil (S25) at its end. Until the branch has loaded it says "the branch", with no address and no pencil.
        val info = (state as? BranchState.Ready)?.info
        Screen(
            title = info?.let { if (lang == Lang.he) it.name_he else it.name_en } ?: str(K.BRANCH_TITLE),
            subtitle = info?.let { if (lang == Lang.he) it.address_he else it.address_en },
            icon = AppIcons.MapPin,
            modifier = if (gallery != null) Modifier.clearAndSetSemantics {} else Modifier,
            actions = {
                ChainLogo()
                if (info != null && edit != null) {
                    EditButton(str(K.BRANCH_EDIT), edit.info, Modifier.padding(start = 8.dp).testTag("branch-edit-open-info"))
                }
            },
        ) {
            BranchPage(
                state = state,
                today = today,
                images = images,
                links = links,
                onRetry = { branch.load() },
                onExpired = { branch.onMediaExpired() },
                onOpenGallery = { gallery = it },
                teamSlot = {
                    TeamList(
                        state = teamState,
                        lang = lang,
                        images = images,
                        onOpen = onOpenCard,
                        onRetry = { scope.launch { team.load() } },
                        onExpired = { scope.launch { team.onMediaExpired() } },
                    )
                },
            )
        }
        gallery?.let { i ->
            GalleryPopup(state, i, images, onClose = { gallery = null }, onExpired = { branch.onMediaExpired() })
        }
    }
}
