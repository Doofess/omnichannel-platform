package dev.omni.pilot.branch

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.BranchInfo
import dev.omni.pilot.api.model.BranchInfoGallery
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.media.LocalRemoteImages
import dev.omni.pilot.media.RemoteImage
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniCard
import dev.omni.pilot.ui.theme.LocalOmniColors

internal const val GALLERY_MAX = 8
/** Each gallery picture is this share of the row width: about a third, so the next picture peeks in from the edge. */
private const val GALLERY_CELL_FRACTION = 0.3f

/**
 * The branch page body, hosted by the Branch tab and by the signed-out screen: background, name and address, contact and
 * map buttons, the gallery row, this week's hours; the tab puts the team list in [teamSlot]. It does not scroll itself.
 * A picture that fails calls [onExpired]; a gallery tap calls [onOpenGallery] with the picture's index.
 */
@Composable
fun BranchPage(
    state: BranchState,
    lang: Lang,
    today: java.time.LocalDate,
    images: RemoteImages,
    links: ExternalLinks,
    onRetry: () -> Unit,
    onExpired: () -> Unit,
    onOpenGallery: (index: Int) -> Unit,
    teamSlot: @Composable () -> Unit = {},
    edit: BranchEditActions? = null,
) {
    CompositionLocalProvider(LocalRemoteImages provides images) {
        Column(Modifier.fillMaxWidth().testTag("branch-page"), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            when (state) {
                BranchState.Loading -> Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(Modifier.testTag("branch-loading"))
                }

                BranchState.Failed -> {
                    Banner(str(K.BRANCH_LOAD_FAILED), tone = BannerTone.Danger)
                    OmniButton(str(K.COMMON_RETRY), onClick = onRetry, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("branch-retry"))
                }

                is BranchState.Ready -> Ready(state.info, lang, today, links, onExpired, onOpenGallery, edit)
            }
            teamSlot()
        }
    }
}

@Composable
private fun Ready(
    info: BranchInfo,
    lang: Lang,
    today: java.time.LocalDate,
    links: ExternalLinks,
    onExpired: () -> Unit,
    onOpenGallery: (Int) -> Unit,
    edit: BranchEditActions?,
) {
    val c = LocalOmniColors.current
    val name = if (lang == Lang.he) info.name_he else info.name_en
    val address = if (lang == Lang.he) info.address_he else info.address_en
    val background = info.background?.takeIf { it.content_type.value.startsWith("image/") }
    if (background != null) {
        RemoteImage(
            mediaId = background.media_id,
            url = background.url,
            contentDescription = null,
            modifier = Modifier.fillMaxWidth().height(160.dp).clip(RoundedCornerShape(12.dp)).testTag("branch-background"),
            targetPx = 800,
            fallback = { Box(Modifier.fillMaxWidth().height(160.dp).clip(RoundedCornerShape(12.dp)).background(c.border)) },
            onExpired = onExpired,
        )
    }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(name, style = MaterialTheme.typography.headlineSmall, color = c.text, modifier = Modifier.testTag("branch-name"))
        MutedText(address)
    }
    ContactButtons(info, links)
    if (edit != null) EditButtons(edit)
    val pictures = info.gallery.take(GALLERY_MAX)
    if (pictures.isNotEmpty()) GalleryRow(pictures, onExpired, onOpenGallery)
    OmniCard(onClick = null, modifier = Modifier.fillMaxWidth().testTag("branch-hours")) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(str(K.HOURS_TITLE), style = MaterialTheme.typography.titleMedium, color = c.text)
            HoursWeek(hoursWeek(info.hours.days, today))
        }
    }
}

/**
 * The gallery as one row of square pictures with rounded corners (D413), no heading. A [LazyRow] follows the layout direction, so
 * in Hebrew the first picture is at the right and the row scrolls from right to left, as reading goes. Cells are
 * `gallery-<index>`; a tap calls [onOpen] with the index.
 */
@Composable
private fun GalleryRow(pictures: List<BranchInfoGallery>, onExpired: () -> Unit, onOpen: (Int) -> Unit) {
    val c = LocalOmniColors.current
    LazyRow(Modifier.fillMaxWidth().testTag("branch-gallery"), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        itemsIndexed(pictures, key = { _, pic -> pic.media_id }) { index, pic ->
            Box(
                Modifier.fillParentMaxWidth(GALLERY_CELL_FRACTION).aspectRatio(1f).clip(RoundedCornerShape(12.dp))
                    .clickable { onOpen(index) }.testTag("gallery-$index"),
            ) {
                RemoteImage(
                    mediaId = pic.media_id,
                    url = pic.url,
                    smallUrl = pic.small_url,
                    contentDescription = str(K.VIEWER_PICTURE_OF, "n" to (index + 1), "total" to pictures.size),
                    modifier = Modifier.fillMaxSize(),
                    targetPx = 360,
                    fallback = { Box(Modifier.fillMaxSize().background(c.border)) },
                    onExpired = onExpired,
                )
            }
        }
    }
}

/** The manager's one edit button under the contact buttons (D413); the gallery and location editors open from the edit screen. */
@Composable
private fun EditButtons(edit: BranchEditActions) {
    OmniButton(str(K.BRANCH_EDIT_TITLE), onClick = edit.info, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("branch-edit-open-info"), icon = Icons.Filled.Edit)
}
