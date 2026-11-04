package dev.omni.pilot.branch

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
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
private const val GALLERY_COLUMNS = 4

/**
 * The branch page body, hosted by the Branch tab and by the signed-out screen: background, name and address, contact and
 * map buttons, this week's hours and the gallery; the tab puts the team list in [teamSlot]. It does not scroll itself.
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
    OmniCard(onClick = null, modifier = Modifier.fillMaxWidth().testTag("branch-hours")) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(str(K.HOURS_TITLE), style = MaterialTheme.typography.titleMedium, color = c.text)
            HoursWeek(hoursWeek(info.hours.days, today))
        }
    }
    val pictures = info.gallery.take(GALLERY_MAX)
    if (pictures.isNotEmpty()) {
        Column(Modifier.testTag("branch-gallery"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(str(K.BRANCH_GALLERY), style = MaterialTheme.typography.titleMedium, color = c.text)
            pictures.chunked(GALLERY_COLUMNS).forEachIndexed { rowIndex, row ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEachIndexed { col, pic ->
                        val index = rowIndex * GALLERY_COLUMNS + col
                        Box(Modifier.weight(1f).aspectRatio(1f).clip(RoundedCornerShape(8.dp)).clickable { onOpenGallery(index) }.testTag("gallery-$index")) {
                            RemoteImage(
                                mediaId = pic.media_id,
                                url = pic.url,
                                contentDescription = str(K.VIEWER_PICTURE_OF, "n" to (index + 1), "total" to pictures.size),
                                modifier = Modifier.fillMaxWidth().aspectRatio(1f),
                                targetPx = 240,
                                fallback = { Box(Modifier.fillMaxWidth().aspectRatio(1f).background(c.border)) },
                                onExpired = onExpired,
                            )
                        }
                    }
                    repeat(GALLERY_COLUMNS - row.size) { Box(Modifier.weight(1f)) }
                }
            }
        }
    }
}

/** The manager's three edit buttons under the contact buttons (plan 37b ruling 18); location only when its route exists. */
@Composable
private fun EditButtons(edit: BranchEditActions) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OmniButton(str(K.BRANCH_EDIT_TITLE), onClick = edit.info, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("branch-edit-open-info"))
        OmniButton(str(K.BRANCH_EDIT_GALLERY), onClick = edit.gallery, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("branch-edit-open-gallery"))
        edit.location?.let {
            OmniButton(str(K.BRANCH_EDIT_LOCATION), onClick = it, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("branch-edit-open-location"))
        }
    }
}
