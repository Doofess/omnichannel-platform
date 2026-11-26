package dev.omni.pilot.branch.edit

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.members.fieldTarget
import dev.omni.pilot.members.rememberFieldTarget
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.theme.LocalOmniColors
import dev.omni.pilot.upload.PictureButtons
import dev.omni.pilot.upload.rememberPdfSource
import dev.omni.pilot.upload.rememberPhotoSource

private const val CERTIFICATE_SLOT = "certificate"

/**
 * Adds one certificate (port of `CertificateEditor.tsx`) over the card editor's own [model]: choose a photo (picker or
 * camera, never cropped, D342) or a PDF, then a title (and, for a manager, the editor's one reason). The file and its
 * preview are prepared at once and uploaded only on Save, so a failed upload keeps the choice and a retry sends only what
 * did not finish. Android's back abandons the add and deletes the prepared files, except while a write is out.
 * [onDone] runs once after the certificate was added.
 * Tags: `cert-add-screen`, `cert-add-error`, `cert-add-pdf`, `cert-add-preparing`, `cert-add-preview`,
 * `cert-add-title`, `cert-add-reason`, `cert-add-save`, `cert-add-uploading`.
 */
@Composable
fun CertificateAddScreen(model: CardEditModel, onDone: () -> Unit, onBack: () -> Unit) {
    val state by model.state.collectAsState()
    val c = LocalOmniColors.current
    // A write started on this page ends it; a count from before it opened (or from before a rotation) does not.
    val opened = rememberSaveable { model.state.value.certificateWrites }
    LaunchedEffect(state.certificateWrites) { if (state.certificateWrites > opened) onDone() }
    // After process death the rebuilt model has no card yet and a result may already be held; the editor page loads it too.
    LaunchedEffect(model) { if (model.state.value.card == null) model.load() }
    val leave = { model.certificateCancel(); onBack() }
    BackHandler { if (!model.state.value.working) leave() }

    val idle = !state.working && !state.preparing
    val photoSource = rememberPhotoSource(CERTIFICATE_SLOT, { _, uri -> model.certificatePicked(uri, pdf = false) }, model::noCamera)
    val pdfSource = rememberPdfSource { uri -> model.certificatePicked(uri, pdf = true) }
    val draft = state.certificateDraft
    val bannerAt = rememberFieldTarget()
    val reasonAt = rememberFieldTarget()
    // Save is pinned, so what a press shows can be out of view (constraint 18).
    LaunchedEffect(state.error) { if (state.error != null) bannerAt.reveal() }
    // A tick from before this composition (the page came back to the top) is not a press.
    val seen = remember { state.focusTick }
    LaunchedEffect(state.focusTick) { if (state.focusTick > seen && state.reasonMissing) reasonAt.reveal(focusIt = true) }
    val prepared = draft?.prepared
    Box(Modifier.testTag("cert-add-screen")) {
        Screen(title = str(K.CERTIFICATE_ADD_TITLE), icon = AppIcons.Certificate,
            // Save stays at the bottom of the page, above the tab bar (S29); no bar before a file is prepared.
            pinned = if (prepared != null) {
                {
                    OmniButton(
                        str(K.CARD_EDIT_SAVE),
                        onClick = model::addCertificate,
                        busy = state.certBusy,
                        enabled = draft.title.isNotBlank() && !state.preparing,
                        modifier = Modifier.testTag("cert-add-save"),
                        icon = AppIcons.FloppyDisk,
                    )
                }
            } else null,
        ) {
            state.error?.let { Banner(resolveError(it, LocalStrings.current), tone = BannerTone.Danger, modifier = Modifier.fieldTarget(bannerAt).testTag("cert-add-error")) }

            Text(str(K.CERTIFICATE_FROM_PHOTO), style = MaterialTheme.typography.titleMedium, color = c.text)
            PictureButtons(photoSource, enabled = idle, onRemove = null)
            OmniButton(str(K.CERTIFICATE_FROM_PDF), onClick = pdfSource, variant = ButtonVariant.Secondary, enabled = idle, modifier = Modifier.testTag("cert-add-pdf"))

            if (state.preparing) {
                Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(Modifier.testTag("cert-add-preparing"))
                }
            }

            if (prepared != null) {
                val shape = RoundedCornerShape(12.dp)
                Box(Modifier.fillMaxWidth().heightIn(max = 240.dp).clip(shape).background(c.border).testTag("cert-add-preview"), contentAlignment = Alignment.Center) {
                    val thumb = draft.thumb
                    if (thumb != null) Image(thumb, contentDescription = null, contentScale = ContentScale.Fit, modifier = Modifier.fillMaxWidth().heightIn(max = 240.dp))
                }
                OmniTextField(
                    value = draft.title,
                    onValueChange = model::certificateTitle,
                    label = str(K.CERTIFICATE_TITLE_LABEL),
                    modifier = Modifier.testTag("cert-add-title"),
                    required = true,
                    maxLength = CERTIFICATE_TITLE_MAX,
                    enabled = !state.working,
                )
                if (state.viewer == CardViewer.Manager) {
                    OmniTextField(
                        value = state.draft.reason,
                        onValueChange = model::setReason,
                        label = str(K.CARD_EDIT_REASON),
                        modifier = Modifier.fieldTarget(reasonAt, focusable = true).testTag("cert-add-reason"),
                        required = true,
                        maxLength = REASON_MAX,
                        error = if (state.reasonMissing) str(K.COMMON_REASON_REQUIRED) else null,
                        enabled = !state.working,
                    )
                }
                if (state.certBusy) Text(str(K.MEDIA_UPLOADING), color = c.muted, modifier = Modifier.testTag("cert-add-uploading"))
            }
        }
    }
}
