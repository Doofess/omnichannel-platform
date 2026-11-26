package dev.omni.pilot.branch.edit

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import dev.omni.pilot.members.fieldTarget
import dev.omni.pilot.members.rememberFieldTarget
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import dev.omni.pilot.media.LocalRemoteImages
import dev.omni.pilot.media.RemoteImage
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.theme.LocalOmniColors
import dev.omni.pilot.upload.CropScreen
import dev.omni.pilot.upload.PictureButtons
import dev.omni.pilot.upload.cropShape
import dev.omni.pilot.upload.rememberPhotoSource
import kotlinx.coroutines.launch

/**
 * The gallery editor as a full screen (plan 37b ruling 14): up to eight pictures in a list, each with earlier, later and remove
 * (no confirmation), the add buttons below (or `gallery.full` at eight), then Save. Earlier and later act on list order, whatever
 * the screen direction. `media_complete: false` locks everything with `branch.mediaUnavailable`. While a pick waits for its crop,
 * [CropScreen] covers the list. [onDone] runs once after a save. Android's back leaves without saving and is swallowed while a Save is out.
 * Tags: `gallery-edit-screen`, `gallery-edit-loading`, `gallery-edit-error`, `gallery-edit-retry`,
 * `gallery-item-{key}`, `gallery-earlier-{key}`, `gallery-later-{key}`, `gallery-remove-{key}`, `gallery-add`, `gallery-full`,
 * `gallery-edit-media-locked`, `gallery-edit-uploading`, `gallery-save`.
 */
@Composable
fun GalleryEditScreen(model: GalleryEditModel, images: RemoteImages, onDone: () -> Unit) {
    val state by model.state.collectAsState()
    val scope = rememberCoroutineScope()
    LaunchedEffect(model) { model.load() }
    BackHandler(enabled = state.busy) {}
    LaunchedEffect(state.done) { if (state.done) onDone() }
    val cropping = state.pick.cropping
    CompositionLocalProvider(LocalRemoteImages provides images) {
        Box(Modifier.fillMaxSize().testTag("gallery-edit-screen")) {
            Screen(title = str(K.BRANCH_EDIT_GALLERY), icon = AppIcons.Images,
                modifier = if (cropping != null) Modifier.clearAndSetSemantics {} else Modifier,
                // Save stays at the bottom of the page, above the tab bar (S29); no bar while the gallery is not loaded.
                pinned = if (state.info != null) {
                    {
                        OmniButton(
                            str(K.BRANCH_EDIT_SAVE),
                            onClick = model::save,
                            busy = state.busy,
                            enabled = state.hasChanges() && !state.pick.preparing,
                            modifier = Modifier.testTag("gallery-save"),
                            icon = AppIcons.FloppyDisk,
                        )
                    }
                } else null,
            ) {
                if (state.info == null) {
                    val error = state.error
                    if (error == null) {
                        Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                            CircularProgressIndicator(Modifier.testTag("gallery-edit-loading"))
                        }
                    } else {
                        Banner(resolveError(error, LocalStrings.current), tone = BannerTone.Danger, modifier = Modifier.testTag("gallery-edit-error"))
                        OmniButton(str(K.COMMON_RETRY), onClick = { scope.launch { model.load() } }, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("gallery-edit-retry"))
                    }
                } else {
                    Editor(model, state, reread = { scope.launch { model.onMediaExpired() } })
                }
            }
            if (cropping != null) {
                CropScreen(
                    image = cropping.image,
                    shape = cropping.purpose.cropShape,
                    onApply = { model.cropApplied(it) },
                    onSkip = { model.cropApplied(null) },
                    onBack = model::cropCancelled,
                )
            }
        }
    }
}

@Composable
private fun Editor(model: GalleryEditModel, state: GalleryEditState, reread: () -> Unit) {
    val c = LocalOmniColors.current
    val unlocked = !state.mediaLocked
    val idle = unlocked && !state.busy
    val bannerAt = rememberFieldTarget()
    // Save is pinned, so the error can be out of view (constraint 18).
    val shownError = state.error ?: state.pick.error
    LaunchedEffect(shownError, state.pick.noCameraTick) { if (shownError != null) bannerAt.reveal() }
    shownError?.let {
        Banner(resolveError(it, LocalStrings.current), tone = BannerTone.Danger, modifier = Modifier.fieldTarget(bannerAt).testTag("gallery-edit-error"))
    }
    state.items.forEachIndexed { i, item ->
        Row(
            Modifier.fillMaxWidth().testTag("gallery-item-${item.key}"),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.size(96.dp).clip(RoundedCornerShape(12.dp)).background(c.border)) {
                when (item) {
                    is GalleryItem.New -> item.thumb?.let { Image(it, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize()) }
                    is GalleryItem.Existing -> RemoteImage(
                        mediaId = item.ref.media_id,
                        url = item.ref.url,
                        smallUrl = item.ref.small_url,
                        contentDescription = null,
                        modifier = Modifier.matchParentSize(),
                        targetPx = 288,
                        onExpired = reread,
                    )
                }
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                OmniButton(
                    str(K.GALLERY_MOVE_EARLIER), onClick = { model.moveEarlier(i) }, variant = ButtonVariant.Secondary,
                    enabled = idle && i > 0, modifier = Modifier.testTag("gallery-earlier-${item.key}"),
                )
                OmniButton(
                    str(K.GALLERY_MOVE_LATER), onClick = { model.moveLater(i) }, variant = ButtonVariant.Secondary,
                    enabled = idle && i < state.items.lastIndex, modifier = Modifier.testTag("gallery-later-${item.key}"),
                )
                OmniButton(
                    str(K.MEDIA_REMOVE), onClick = { model.remove(i) }, variant = ButtonVariant.Quiet,
                    enabled = idle, modifier = Modifier.testTag("gallery-remove-${item.key}"),
                )
            }
        }
    }
    if (!unlocked) {
        MutedText(str(K.BRANCH_MEDIA_UNAVAILABLE), Modifier.testTag("gallery-edit-media-locked"))
    } else if (state.full) {
        MutedText(str(K.GALLERY_FULL), Modifier.testTag("gallery-full"))
    } else {
        val source = rememberPhotoSource(SLOT_GALLERY, model::picked, model::noCamera)
        Column(Modifier.fillMaxWidth().testTag("gallery-add"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(str(K.GALLERY_ADD), style = MaterialTheme.typography.titleMedium, color = c.text)
            PictureButtons(source, enabled = idle && !state.pick.preparing, onRemove = null)
        }
    }
    if (state.busy) Text(str(K.MEDIA_UPLOADING), color = c.muted, modifier = Modifier.testTag("gallery-edit-uploading"))
}
