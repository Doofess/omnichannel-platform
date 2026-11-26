package dev.omni.pilot.branch.edit

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.StaffCard
import dev.omni.pilot.branch.Avatar
import dev.omni.pilot.media.LocalRemoteImages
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
import dev.omni.pilot.members.fieldTarget
import dev.omni.pilot.members.rememberFieldTarget
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.theme.LocalOmniColors
import dev.omni.pilot.upload.CropScreen
import dev.omni.pilot.upload.cropShape
import dev.omni.pilot.upload.rememberPhotoSource
import kotlinx.coroutines.launch

/**
 * The card editor as a full screen (D277, plan 37b ruling 9): photo and background with choose, take and remove, the bio
 * with its counter, the phone switch, one address per network, a manager's reason, and Save. A role that may not upload (never the owner of the card)
 * sees `cardEdit.mediaNeedsRole` instead of the picture controls; `media_complete: false` hides them with
 * `branch.mediaUnavailable`. While a pick waits for its crop, [CropScreen] covers the form. [onDone] runs once after a
 * save. Android's back leaves without saving and is swallowed while a Save is out.
 * Tags: `card-editor`, `card-edit-loading`, `card-edit-error`, `card-edit-retry`, `card-edit-photo`,
 * `card-edit-background`, `card-edit-bio`, `card-edit-phone`, `link-{platform}`, `reason-input`, `card-save`, and the certificate
 * list's tags ([CertificateList]); [onAddCertificate] opens the add page.
 */
@Composable
fun CardEditScreen(model: CardEditModel, images: RemoteImages, onDone: () -> Unit, onAddCertificate: () -> Unit = {}) {
    val state by model.state.collectAsState()
    val scope = rememberCoroutineScope()
    LaunchedEffect(model) { model.load() }
    // Leaving while Save is out would delete the prepared pictures under the write; the system back waits, as Back does.
    BackHandler(enabled = state.working) {}
    LaunchedEffect(state.done) { if (state.done) onDone() }
    val card = state.card
    val title = if (card != null && state.viewer == CardViewer.Manager) str(K.CARD_EDIT_TITLE) + " · " + card.display_name else str(K.CARD_EDIT_TITLE)
    val cropping = state.cropping
    CompositionLocalProvider(LocalRemoteImages provides images) {
        Box(Modifier.fillMaxSize().testTag("card-editor")) {
            // While the crop screen is up the form behind it is out of the accessibility tree.
            Screen(title = title, icon = AppIcons.IdentificationCard,
                modifier = if (cropping != null) Modifier.clearAndSetSemantics {} else Modifier,
                // Save stays at the bottom of the page, above the tab bar (S29); no bar while the card is not loaded.
                pinned = if (card != null) {
                    {
                        OmniButton(
                            str(K.CARD_EDIT_SAVE),
                            onClick = model::save,
                            busy = state.busy,
                            enabled = state.hasChanges() && !state.preparing && !state.certBusy,
                            modifier = Modifier.testTag("card-save"),
                            icon = AppIcons.FloppyDisk,
                        )
                    }
                } else null,
            ) {
                if (card == null) {
                    val error = state.error
                    if (error == null) {
                        Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                            CircularProgressIndicator(Modifier.testTag("card-edit-loading"))
                        }
                    } else {
                        Banner(resolveError(error, LocalStrings.current), tone = BannerTone.Danger, modifier = Modifier.testTag("card-edit-error"))
                        OmniButton(str(K.COMMON_RETRY), onClick = { scope.launch { model.load() } }, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("card-edit-retry"))
                    }
                } else {
                    Form(model, state, card, onAddCertificate)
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
private fun Form(model: CardEditModel, state: CardEditState, card: StaffCard, onAddCertificate: () -> Unit) {
    val c = LocalOmniColors.current
    val idle = !state.working && !state.preparing
    val bannerAt = rememberFieldTarget()
    val reasonAt = rememberFieldTarget()
    val linkAt = rememberFieldTarget()
    // Save is pinned, so what a press shows can be out of view (constraint 18).
    LaunchedEffect(state.error, state.noCameraTick) { if (state.error != null) bannerAt.reveal() }
    // A tick from before this composition (the page came back to the top) is not a press.
    val seen = remember { state.focusTick }
    LaunchedEffect(state.focusTick) {
        if (state.focusTick > seen) {
            if (state.reasonMissing) reasonAt.reveal(focusIt = true) else if (state.draft.links.any { it.invalid }) linkAt.reveal(focusIt = true)
        }
    }
    state.error?.let { Banner(resolveError(it, LocalStrings.current), tone = BannerTone.Danger, modifier = Modifier.fieldTarget(bannerAt).testTag("card-edit-error")) }

    if (!state.mayUpload) {
        Banner(str(K.CARD_EDIT_MEDIA_NEEDS_ROLE), modifier = Modifier.testTag("card-edit-needs-role"))
    } else {
        val controls = !state.mediaLocked
        val photoSource = rememberPhotoSource(SLOT_PHOTO, model::picked, model::noCamera)
        val backgroundSource = rememberPhotoSource(SLOT_BACKGROUND, model::picked, model::noCamera)
        PictureSlotEditor(
            label = str(K.CARD_EDIT_PHOTO),
            slot = state.draft.photo,
            storedId = card.photo?.media_id,
            storedUrl = card.photo?.url,
            storedSmallUrl = card.photo?.small_url,
            wide = false,
            controls = controls,
            enabled = idle,
            source = photoSource,
            onRemove = { model.removePicture(SLOT_PHOTO) },
            keepStored = true,
            fallback = { Avatar(card.display_name, 96.dp) },
            tag = "card-edit-photo",
        )
        // The background stays with the trainer, the consultant and the manager family, on their own card too.
        if (state.mayBackground) {
            PictureSlotEditor(
                label = str(K.CARD_EDIT_BACKGROUND),
                slot = state.draft.background,
                storedId = card.background?.media_id,
                storedUrl = card.background?.url,
                wide = true,
                controls = controls,
                enabled = idle,
                source = backgroundSource,
                onRemove = { model.removePicture(SLOT_BACKGROUND) },
                fallback = {},
                tag = "card-edit-background",
            )
        }
        if (!controls) MutedText(str(K.BRANCH_MEDIA_UNAVAILABLE), Modifier.testTag("card-edit-media-locked"))
        if (state.busy) Text(str(K.MEDIA_UPLOADING), color = c.muted, modifier = Modifier.testTag("card-edit-uploading"))
    }

    OmniTextField(
        value = state.draft.bio,
        onValueChange = model::setBio,
        label = str(K.CARD_EDIT_BIO),
        modifier = Modifier.testTag("card-edit-bio"),
        multiline = true,
        maxLength = BIO_MAX,
        enabled = !state.busy,
    )
    MutedText(isolate("${state.draft.bio.length} / $BIO_MAX"))

    if (phoneSwitchOffered(state.viewer, state.draft.phoneVisible)) {
        Row(
            Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp)
                .toggleable(value = state.draft.phoneVisible, enabled = !state.busy, role = Role.Switch, onValueChange = model::setPhoneVisible)
                .testTag("card-edit-phone"),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(str(K.CARD_EDIT_SHOW_PHONE), color = c.text, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
            Switch(
                checked = state.draft.phoneVisible,
                onCheckedChange = null,
                colors = SwitchDefaults.colors(
                    checkedThumbColor = c.onAccent, checkedTrackColor = c.accent,
                    uncheckedThumbColor = c.muted, uncheckedTrackColor = c.bg, uncheckedBorderColor = c.border,
                ),
            )
        }
        MutedText(str(K.CARD_EDIT_SHOW_PHONE_HELP))
    }

    SocialLinksEditor(state.draft.links, enabled = !state.busy, onChange = model::setLink, invalidAt = linkAt)

    CertificateList(model, state, card, onAdd = onAddCertificate)

    if (state.viewer == CardViewer.Manager) {
        OmniTextField(
            value = state.draft.reason,
            onValueChange = model::setReason,
            label = str(K.CARD_EDIT_REASON),
            modifier = Modifier.fieldTarget(reasonAt, focusable = true).testTag("reason-input"),
            required = true,
            maxLength = REASON_MAX,
            error = if (state.reasonMissing) str(K.COMMON_REASON_REQUIRED) else null,
            enabled = !state.busy,
        )
    }
}
