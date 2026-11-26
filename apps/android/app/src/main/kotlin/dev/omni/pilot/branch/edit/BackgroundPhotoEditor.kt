package dev.omni.pilot.branch.edit

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.drawsIcon
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors
import dev.omni.pilot.upload.PhotoSource

/** The black at the top of the fade that keeps the white icons readable on a bright picture (S28: about 45%). */
private const val FADE_ALPHA = 0.45f
private val FADE_HEIGHT = 64.dp

/**
 * The branch background (S28): the label, the 12:5 picture and, when [controls] is on, the controls over it instead of buttons
 * under it. With a picture: a faint dark fade along its top edge, a trash at the start corner ([onRemove]: the draft says
 * remove, nothing is sent before Save, no confirmation) and a pencil at the end corner, bare white outline icons in 48 dp
 * targets. The pencil opens a centred window (D236) with "Choose photo", "Take photo" (both through [source]) and "Crop the
 * Picture" ([onRecrop]: the picture shown, as a new pick or as saved). With no picture: a plus in the middle of the empty
 * frame that opens the same window without the crop. [enabled] is off while a Save is out or a picture is being prepared.
 * [source] belongs to the form, not to this window, so a camera result that arrives after the window has closed (or after the
 * activity was recreated) still reaches the model. The card editor keeps [PictureSlotEditor].
 *
 * Tags: [tag] the whole slot, `{tag}-preview` the picture, `{tag}-fade`, `{tag}-remove`, `{tag}-change`, `{tag}-add`, and the
 * window `{tag}-dialog` with `-pick`, `-take`, `-crop`, `-cancel`.
 */
@Composable
internal fun BackgroundPhotoEditor(
    label: String,
    slot: PictureSlot,
    storedId: String?,
    storedUrl: String?,
    controls: Boolean,
    enabled: Boolean,
    source: PhotoSource,
    onRemove: () -> Unit,
    onRecrop: () -> Unit,
    tag: String,
    modifier: Modifier = Modifier,
) {
    val c = LocalOmniColors.current
    val has = slot.hasPicture(storedId)
    var open by remember { mutableStateOf(false) }
    Column(modifier.fillMaxWidth().testTag(tag), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(label, style = MaterialTheme.typography.titleMedium, color = c.text)
        PictureSlotPicture(label, slot, storedId, storedUrl, null, wide = true, fallback = {}, tag = tag) {
            if (controls) {
                if (has) {
                    Controls(enabled, tag, onRemove = onRemove, onChange = { open = true })
                } else {
                    PhotoControl(
                        AppIcons.Plus, str(K.BRANCH_EDIT_BACKGROUND_ADD), enabled, { open = true }, "$tag-add",
                        Modifier.align(Alignment.Center), c.text, plain = true,
                    )
                }
            }
        }
    }
    if (open && controls) {
        val close = { open = false }
        OmniDialog(
            title = str(if (has) K.BRANCH_EDIT_BACKGROUND_EDIT else K.BRANCH_EDIT_BACKGROUND_ADD),
            onDismiss = close,
            testTag = "$tag-dialog",
        ) {
            Column(Modifier.fillMaxWidth().padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                // A choice closes the window first; the launcher it then calls belongs to the form.
                OmniButton(
                    str(K.MEDIA_PICK), onClick = { close(); source.pick() }, variant = ButtonVariant.Secondary,
                    modifier = Modifier.testTag("$tag-dialog-pick"), icon = AppIcons.Images,
                )
                OmniButton(
                    str(K.MEDIA_TAKE_PHOTO), onClick = { close(); source.capture() }, variant = ButtonVariant.Secondary,
                    modifier = Modifier.testTag("$tag-dialog-take"), icon = AppIcons.Camera,
                )
                if (has) {
                    OmniButton(
                        str(K.CROP_TITLE), onClick = { close(); onRecrop() }, variant = ButtonVariant.Secondary,
                        modifier = Modifier.testTag("$tag-dialog-crop"),
                    )
                }
                OmniButton(
                    str(K.COMMON_CANCEL), onClick = close, variant = ButtonVariant.Quiet,
                    modifier = Modifier.testTag("$tag-dialog-cancel"),
                )
            }
        }
    }
}

/** The fade, the trash at the start and the pencil at the end. Row puts its first child at the start edge, so Hebrew mirrors them. */
@Composable
private fun BoxScope.Controls(enabled: Boolean, tag: String, onRemove: () -> Unit, onChange: () -> Unit) {
    Box(
        Modifier.align(Alignment.TopCenter).fillMaxWidth().height(FADE_HEIGHT)
            .background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = FADE_ALPHA), Color.Transparent)))
            .testTag("$tag-fade"),
    )
    Row(Modifier.align(Alignment.TopCenter).fillMaxWidth().padding(4.dp), horizontalArrangement = Arrangement.SpaceBetween) {
        PhotoControl(AppIcons.Trash, str(K.MEDIA_REMOVE), enabled, onRemove, "$tag-remove", Modifier, Color.White)
        PhotoControl(AppIcons.PencilSimple, str(K.BRANCH_EDIT_BACKGROUND_EDIT), enabled, onChange, "$tag-change", Modifier, Color.White)
    }
}

/**
 * One control over the picture: a 48 dp target with a bare icon, no background. Over the fade it is the icon's outline form
 * (a tone layer would show as a grey patch on the picture); [plain] draws the whole icon, 48 dp, on the empty frame.
 */
@Composable
private fun PhotoControl(
    icon: ImageVector,
    label: String,
    enabled: Boolean,
    onClick: () -> Unit,
    tag: String,
    modifier: Modifier,
    tint: Color,
    plain: Boolean = false,
) {
    val shown = if (plain) icon else AppIcons.outline(icon)
    Box(
        modifier.size(48.dp).testTag(tag)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            shown, contentDescription = null, tint = if (enabled) tint else tint.copy(alpha = 0.45f),
            modifier = Modifier.size(if (plain) 48.dp else 24.dp).drawsIcon("button-icon", shown),
        )
    }
}
