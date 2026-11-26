package dev.omni.pilot.branch.edit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.Certificate
import dev.omni.pilot.api.model.StaffCard
import dev.omni.pilot.media.RemoteImage
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniCard
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * The card's certificates in the editor (port of the list in `CardEditorDialog.tsx`): each one with its preview and title,
 * move up and down (off at the ends), rename and remove, and `certificate.add` below when the role may upload, the server
 * allows pictures and there are fewer than twelve. Rename and remove are centred windows; they close when their write
 * succeeded. Every action is its own write that replaces the card. [onAdd] opens the add page.
 * Tags: `card-certificates-editor`, `cert-{id}`, `cert-up-{id}`, `cert-down-{id}`, `cert-rename-{id}`, `cert-remove-{id}`,
 * `cert-add`, `cert-reason-missing`; windows `cert-rename-dialog` (`cert-rename-field`, `cert-rename-save`, `cert-rename-reason`)
 * and `cert-remove-dialog` (`cert-remove-confirm`, `cert-remove-reason`), both with `cert-dialog-error`.
 */
@Composable
fun CertificateList(model: CardEditModel, state: CardEditState, card: StaffCard, onAdd: () -> Unit) {
    val c = LocalOmniColors.current
    val items = card.certificates.sortedBy { it.position }
    val idle = !state.working && !state.preparing
    var renamingId by rememberSaveable { mutableStateOf<String?>(null) }
    var renamingTitle by rememberSaveable { mutableStateOf("") }
    var removingId by rememberSaveable { mutableStateOf<String?>(null) }

    Column(Modifier.fillMaxWidth().testTag("card-certificates-editor"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(str(K.CARD_CERTIFICATES), style = MaterialTheme.typography.titleMedium, color = c.text)
        items.forEachIndexed { i, cert ->
            CertificateRow(
                cert = cert,
                canUp = i > 0,
                canDown = i < items.lastIndex,
                editable = state.mayUpload,
                enabled = idle,
                onUp = { model.moveCertificate(cert.id, up = true) },
                onDown = { model.moveCertificate(cert.id, up = false) },
                onRename = { model.clearError(); renamingTitle = cert.title; renamingId = cert.id },
                onRemove = { model.clearError(); removingId = cert.id },
            )
        }
        // A move pressed by a manager with no reason typed: the reason field is further down, so say it here too.
        if (state.reasonMissing && state.viewer == CardViewer.Manager && renamingId == null && removingId == null) {
            Text(str(K.COMMON_REASON_REQUIRED), color = c.danger, modifier = Modifier.testTag("cert-reason-missing"))
        }
        if (state.mayUpload && !state.mediaLocked && items.size < CERTIFICATES_MAX) {
            OmniButton(str(K.CERTIFICATE_ADD), onClick = onAdd, variant = ButtonVariant.Secondary, enabled = idle, modifier = Modifier.testTag("cert-add"), icon = AppIcons.Plus)
        }
    }

    val renaming = items.firstOrNull { it.id == renamingId }
    if (renaming != null) {
        RenameDialog(model, state, renaming.id, renamingTitle, { renamingTitle = it }, onClose = { renamingId = null })
    }
    val removing = items.firstOrNull { it.id == removingId }
    if (removing != null) {
        RemoveDialog(model, state, removing.id, onClose = { removingId = null })
    }
}

@Composable
private fun CertificateRow(
    cert: Certificate,
    canUp: Boolean,
    canDown: Boolean,
    /** False for a role that may not upload (ruling 2): the row shows the certificate only, under the note. */
    editable: Boolean,
    enabled: Boolean,
    onUp: () -> Unit,
    onDown: () -> Unit,
    onRename: () -> Unit,
    onRemove: () -> Unit,
) {
    val c = LocalOmniColors.current
    OmniCard(onClick = null, modifier = Modifier.fillMaxWidth().testTag("cert-${cert.id}")) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                val shape = RoundedCornerShape(8.dp)
                RemoteImage(
                    mediaId = cert.preview.media_id,
                    url = cert.preview.url,
                    contentDescription = null,
                    modifier = Modifier.size(64.dp).clip(shape),
                    targetPx = 192,
                    fallback = { Box(Modifier.size(64.dp).clip(shape).background(c.border)) },
                )
                Text(cert.title, color = c.text, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            }
            if (editable) {
                // The two moves follow the list order, not the screen direction.
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OmniButton(str(K.CERTIFICATE_MOVE_UP), onClick = onUp, variant = ButtonVariant.Quiet, enabled = enabled && canUp, modifier = Modifier.weight(1f).testTag("cert-up-${cert.id}"))
                    OmniButton(str(K.CERTIFICATE_MOVE_DOWN), onClick = onDown, variant = ButtonVariant.Quiet, enabled = enabled && canDown, modifier = Modifier.weight(1f).testTag("cert-down-${cert.id}"))
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OmniButton(str(K.CERTIFICATE_RENAME), onClick = onRename, variant = ButtonVariant.Secondary, enabled = enabled, modifier = Modifier.weight(1f).testTag("cert-rename-${cert.id}"))
                    OmniButton(str(K.CERTIFICATE_REMOVE), onClick = onRemove, variant = ButtonVariant.Secondary, enabled = enabled, modifier = Modifier.weight(1f).testTag("cert-remove-${cert.id}"))
                }
            }
        }
    }
}

/** The editor's one manager reason, repeated in a window so the press that needs it shows the red line next to itself. */
@Composable
private fun ReasonField(model: CardEditModel, state: CardEditState, tag: String) {
    if (state.viewer != CardViewer.Manager) return
    OmniTextField(
        value = state.draft.reason,
        onValueChange = model::setReason,
        label = str(K.CARD_EDIT_REASON),
        modifier = Modifier.testTag(tag),
        required = true,
        maxLength = REASON_MAX,
        error = if (state.reasonMissing) str(K.COMMON_REASON_REQUIRED) else null,
        enabled = !state.certBusy,
    )
}

/** Closes the window once a certificate write that began after it opened has succeeded. */
@Composable
private fun CloseWhenWritten(state: CardEditState, onClose: () -> Unit) {
    val opened = remember { state.certificateWrites }
    LaunchedEffect(state.certificateWrites) { if (state.certificateWrites > opened) onClose() }
}

@Composable
private fun RenameDialog(model: CardEditModel, state: CardEditState, id: String, title: String, onTitle: (String) -> Unit, onClose: () -> Unit) {
    CloseWhenWritten(state, onClose)
    OmniDialog(
        title = str(K.CERTIFICATE_RENAME),
        onDismiss = onClose,
        dismissEnabled = !state.certBusy,
        canDismiss = { !model.state.value.certBusy },
        testTag = "cert-rename-dialog",
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            state.error?.let { Banner(resolveError(it, LocalStrings.current), tone = BannerTone.Danger, modifier = Modifier.testTag("cert-dialog-error")) }
            OmniTextField(
                value = title,
                onValueChange = { onTitle(it.take(CERTIFICATE_TITLE_MAX)) },
                label = str(K.CERTIFICATE_TITLE_LABEL),
                modifier = Modifier.testTag("cert-rename-field"),
                required = true,
                maxLength = CERTIFICATE_TITLE_MAX,
                enabled = !state.certBusy,
            )
            ReasonField(model, state, "cert-rename-reason")
            OmniButton(
                str(K.CARD_EDIT_SAVE),
                onClick = { model.renameCertificate(id, title) },
                busy = state.certBusy,
                enabled = title.isNotBlank(),
                modifier = Modifier.testTag("cert-rename-save"),
                icon = AppIcons.FloppyDisk,
            )
        }
    }
}

@Composable
private fun RemoveDialog(model: CardEditModel, state: CardEditState, id: String, onClose: () -> Unit) {
    val c = LocalOmniColors.current
    CloseWhenWritten(state, onClose)
    OmniDialog(
        title = str(K.CERTIFICATE_REMOVE),
        onDismiss = onClose,
        dismissEnabled = !state.certBusy,
        canDismiss = { !model.state.value.certBusy },
        testTag = "cert-remove-dialog",
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            state.error?.let { Banner(resolveError(it, LocalStrings.current), tone = BannerTone.Danger, modifier = Modifier.testTag("cert-dialog-error")) }
            Text(str(K.CERTIFICATE_REMOVE_CONFIRM), color = c.text, style = MaterialTheme.typography.bodyLarge)
            ReasonField(model, state, "cert-remove-reason")
            OmniButton(
                str(K.CERTIFICATE_REMOVE),
                onClick = { model.removeCertificate(id) },
                variant = ButtonVariant.Danger,
                busy = state.certBusy,
                modifier = Modifier.testTag("cert-remove-confirm"),
            )
        }
    }
}
