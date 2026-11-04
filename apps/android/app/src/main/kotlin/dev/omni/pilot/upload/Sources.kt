package dev.omni.pilot.upload

import android.content.ActivityNotFoundException
import android.content.Context
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.OmniButton
import java.io.File
import java.util.UUID

/** Where a picture comes from: the gallery or the camera. The result reaches the `onPicked` of [rememberPhotoSource]. */
interface PhotoSource {
    fun pick()
    fun capture()
}

/**
 * The photo picker (`PickVisualMedia`, which falls back to the document picker where the system one is missing, so no
 * media permission is needed) and the camera (`TakePicture` into a file shared through the FileProvider, so there is
 * no `CAMERA` permission either), plan 37b ruling 5. Both launchers are registered on every composition, so a camera
 * result that arrives after the activity was recreated finds its callback. The pending capture, its [slot] and file,
 * is saved with the instance state; the result goes to that slot, not to whatever slot is on screen now. A cancelled
 * capture deletes its file; a successful one leaves it for the caller to prepare and then drop with [discardCapture].
 */
@Composable
fun rememberPhotoSource(slot: String, onPicked: (slot: String, uri: Uri) -> Unit, onNoCamera: () -> Unit): PhotoSource =
    rememberPhotoSource(slot, onPicked, onNoCamera, ::captureUri)

/** [uriFor] shares a capture file with the camera app: the FileProvider, except where a test cannot reach one. */
@Composable
internal fun rememberPhotoSource(
    slot: String,
    onPicked: (slot: String, uri: Uri) -> Unit,
    onNoCamera: () -> Unit,
    uriFor: (Context, File) -> Uri,
): PhotoSource {
    val context = LocalContext.current
    val currentSlot by rememberUpdatedState(slot)
    val picked by rememberUpdatedState(onPicked)
    val noCamera by rememberUpdatedState(onNoCamera)
    var pendingSlot by rememberSaveable { mutableStateOf<String?>(null) }
    var pendingPath by rememberSaveable { mutableStateOf<String?>(null) }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) picked(currentSlot, uri)
    }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { taken ->
        val forSlot = pendingSlot
        val path = pendingPath
        pendingSlot = null
        pendingPath = null
        if (path == null) return@rememberLauncherForActivityResult
        val file = File(path)
        if (taken && forSlot != null) {
            picked(forSlot, uriFor(context, file))
        } else {
            file.delete()
        }
    }

    return remember(context, picker, camera) {
        object : PhotoSource {
            override fun pick() {
                picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
            }

            override fun capture() {
                // One capture at a time: an earlier unanswered one is abandoned.
                pendingPath?.let { File(it).delete() }
                val dir = File(context.cacheDir, "captures").also { it.mkdirs() }
                val file = File(dir, "${UUID.randomUUID()}.jpg")
                pendingSlot = currentSlot
                pendingPath = file.path
                try {
                    camera.launch(uriFor(context, file))
                } catch (_: ActivityNotFoundException) {
                    file.delete()
                    pendingSlot = null
                    pendingPath = null
                    noCamera()
                }
            }
        }
    }
}

internal fun captureUri(context: Context, file: File): Uri =
    FileProvider.getUriForFile(context, "${context.packageName}.captures", file)

/**
 * Deletes the camera file behind a Uri that [rememberPhotoSource] handed to `onPicked`. A successful capture is left
 * in `cache/captures/` for the caller; call this once the copy into media-prep has finished (not in the result
 * callback, which would race that copy), and also when the capture is abandoned. Uris of other authorities (the
 * gallery picker) and names that would leave the captures folder are ignored; deleting twice is harmless.
 */
fun discardCapture(context: Context, uri: Uri) {
    if (uri.authority != "${context.packageName}.captures") return
    val name = uri.lastPathSegment ?: return
    if (name.isEmpty() || name.contains('/') || name.contains('\\') || name == "." || name == "..") return
    File(File(context.cacheDir, "captures"), name).delete()
}

/** Opens the document picker for one PDF and hands back its Uri (a short-lived grant: copy it at once). */
@Composable
fun rememberPdfSource(onPicked: (Uri) -> Unit): () -> Unit {
    val picked by rememberUpdatedState(onPicked)
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) picked(uri)
    }
    return remember(launcher) { { launcher.launch(arrayOf("application/pdf")) } }
}

/** Choose, take and (when [onRemove] is given) remove, in 48 dp buttons. */
@Composable
fun PictureButtons(source: PhotoSource, enabled: Boolean, onRemove: (() -> Unit)?, modifier: Modifier = Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OmniButton(str(K.MEDIA_PICK), onClick = source::pick, variant = ButtonVariant.Secondary, enabled = enabled)
        OmniButton(str(K.MEDIA_TAKE_PHOTO), onClick = source::capture, variant = ButtonVariant.Secondary, enabled = enabled)
        if (onRemove != null) {
            OmniButton(str(K.MEDIA_REMOVE), onClick = onRemove, variant = ButtonVariant.Quiet, enabled = enabled)
        }
    }
}
