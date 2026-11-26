package dev.omni.pilot.branch.edit

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.media.RemoteImage
import dev.omni.pilot.ui.theme.LocalOmniColors
import dev.omni.pilot.upload.PhotoSource
import dev.omni.pilot.upload.PictureButtons
import dev.omni.pilot.upload.PreparedFile

/** What a picture slot will do on Save: keep the stored picture, remove it, or upload [New]'s prepared file. */
sealed interface PictureSlot {
    data object Keep : PictureSlot
    data object Remove : PictureSlot
    data class New(val file: PreparedFile, val thumb: ImageBitmap?) : PictureSlot
}

/**
 * One picture of the card: its label, the picture as it will be after Save (a new one from its thumbnail, a kept one from
 * its stored link, a removed one as [fallback]) and, when [controls] is on, the choose, take and remove buttons.
 * With [keepStored] a stored picture is replaced and never removed: Remove is offered only for a new pick.
 * [wide] is the 12:5 background; otherwise a round 96 dp photo. Tag: [tag] on the whole slot, `{tag}-preview` on the picture.
 */
@Composable
fun PictureSlotEditor(
    label: String,
    slot: PictureSlot,
    storedId: String?,
    storedUrl: String?,
    storedSmallUrl: String? = null,
    wide: Boolean,
    controls: Boolean,
    enabled: Boolean,
    source: PhotoSource,
    onRemove: () -> Unit,
    keepStored: Boolean = false,
    fallback: @Composable () -> Unit,
    tag: String,
    modifier: Modifier = Modifier,
) {
    val c = LocalOmniColors.current
    val has = slot.hasPicture(storedId)
    Column(modifier.fillMaxWidth().testTag(tag), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(label, style = MaterialTheme.typography.titleMedium, color = c.text)
        PictureSlotPicture(label, slot, storedId, storedUrl, storedSmallUrl, wide, fallback, tag)
        if (controls) PictureButtons(source, enabled = enabled, onRemove = if (has && (!keepStored || slot is PictureSlot.New)) onRemove else null)
    }
}

/** Whether the slot will show a picture after Save: a new one, or the stored one ([storedId] not null) when kept. */
internal fun PictureSlot.hasPicture(storedId: String?): Boolean = when (this) {
    PictureSlot.Remove -> false
    is PictureSlot.New -> true
    PictureSlot.Keep -> storedId != null
}

/**
 * The picture of a slot in its frame, tag `{tag}-preview`: a new one from its thumbnail, a kept one from its stored link, a
 * removed one as [fallback]. [overlay] is drawn over the picture inside the frame (the background editor's controls).
 */
@Composable
internal fun PictureSlotPicture(
    label: String,
    slot: PictureSlot,
    storedId: String?,
    storedUrl: String?,
    storedSmallUrl: String?,
    wide: Boolean,
    fallback: @Composable () -> Unit,
    tag: String,
    overlay: @Composable BoxScope.() -> Unit = {},
) {
    val c = LocalOmniColors.current
    val shape = if (wide) RoundedCornerShape(12.dp) else CircleShape
    val frame = if (wide) Modifier.fillMaxWidth().aspectRatio(12f / 5f) else Modifier.size(96.dp)
    Box(frame.clip(shape).background(c.border).testTag("$tag-preview")) {
        when (slot) {
            is PictureSlot.New -> {
                val thumb = slot.thumb
                if (thumb != null) Image(thumb, contentDescription = label, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize())
            }

            PictureSlot.Remove -> fallback()

            PictureSlot.Keep -> RemoteImage(
                mediaId = storedId,
                url = storedUrl,
                smallUrl = if (wide) null else storedSmallUrl,
                contentDescription = label,
                modifier = Modifier.matchParentSize(),
                targetPx = if (wide) 800 else 288,
                fallback = { fallback() },
                onExpired = {},
            )
        }
        overlay()
    }
}
