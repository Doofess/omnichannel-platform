package dev.omni.pilot.branch

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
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
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.media.ImageViewer
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.media.ViewerImage
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Screen
import kotlinx.coroutines.launch

/**
 * The picture viewer over a branch page, opened at [index] of the page's gallery. It keeps only the index (plan 37 ruling 7):
 * the pictures come from [state] on every composition, so a re-read page reaches a viewer that is already open.
 */
@Composable
internal fun GalleryViewer(
    state: BranchState,
    index: Int,
    images: RemoteImages,
    onClose: () -> Unit,
    onExpired: () -> Unit,
) {
    val ready = state as? BranchState.Ready ?: return
    val pictures = ready.info.gallery.take(GALLERY_MAX)
    ImageViewer(
        images = pictures.mapIndexed { i, pic ->
            ViewerImage(pic.media_id, pic.url, str(K.VIEWER_PICTURE_OF, "n" to (i + 1), "total" to pictures.size))
        },
        start = index,
        imagesLoader = images,
        onClose = onClose,
        onExpired = onExpired,
    )
}

/**
 * The signed-in Branch tab (plan 37 Task 7), read-only: the branch page with the team list in its slot; a team row calls
 * [onOpenCard] with the staff id. It reads [branch] and [team] when it opens. A gallery tap opens the picture viewer over the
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
        // While a viewer is open the page behind it is out of the accessibility tree, so TalkBack lands on the viewer.
        Screen(title = str(K.BRANCH_TITLE), modifier = if (gallery != null) Modifier.clearAndSetSemantics {} else Modifier) {
            BranchPage(
                state = state,
                lang = lang,
                today = today,
                images = images,
                links = links,
                onRetry = { branch.load() },
                onExpired = { branch.onMediaExpired() },
                onOpenGallery = { gallery = it },
                edit = edit,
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
            GalleryViewer(state, i, images, onClose = { gallery = null }, onExpired = { branch.onMediaExpired() })
        }
    }
}
