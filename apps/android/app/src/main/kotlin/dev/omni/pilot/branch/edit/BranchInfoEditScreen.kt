package dev.omni.pilot.branch.edit

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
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
import dev.omni.pilot.members.FieldTarget
import dev.omni.pilot.members.fieldTarget
import dev.omni.pilot.members.rememberFieldTarget
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.theme.LocalOmniColors
import dev.omni.pilot.upload.CropScreen
import dev.omni.pilot.upload.cropShape
import dev.omni.pilot.upload.rememberPhotoSource
import kotlinx.coroutines.launch

/**
 * The branch information editor as a full screen (plan 37b ruling 13): the two addresses, the WhatsApp and customer-service
 * phones (left to right, WhatsApp required) and the background picture, then Save. `media_complete: false` hides the
 * picture controls with `branch.mediaUnavailable`; the text still saves. While a pick waits for its crop, [CropScreen] covers
 * the form. [onDone] runs once after a save. Android's back leaves without saving and is swallowed while a Save is out.
 * Tags: `branch-edit-screen`, `branch-edit-loading`, `branch-edit-error`, `branch-edit-retry`,
 * `branch-edit-address-he`, `branch-edit-address-en`, `branch-edit-whatsapp`, `branch-edit-service`,
 * `branch-edit-background`, `branch-edit-media-locked`, `branch-edit-uploading`, `branch-edit-save`, `branch-edit-open-gallery`,
 * `branch-edit-open-location`. The last two open the gallery and location editors ([onOpenGallery], [onOpenLocation]; null hides
 * the location one) and are off while a Save is out.
 */
@Composable
fun BranchInfoEditScreen(
    model: BranchInfoEditModel,
    images: RemoteImages,
    onDone: () -> Unit,
    onOpenGallery: () -> Unit,
    onOpenLocation: (() -> Unit)?,
) {
    val state by model.state.collectAsState()
    val scope = rememberCoroutineScope()
    LaunchedEffect(model) { model.load() }
    // Leaving while Save is out would delete the prepared picture under the write; the system back waits, as Back does.
    BackHandler(enabled = state.busy) {}
    LaunchedEffect(state.done) { if (state.done) onDone() }
    val cropping = state.pick.cropping
    CompositionLocalProvider(LocalRemoteImages provides images) {
        Box(Modifier.fillMaxSize().testTag("branch-edit-screen")) {
            // While the crop screen is up the form behind it is out of the accessibility tree.
            Screen(title = str(K.BRANCH_EDIT_TITLE), icon = AppIcons.Buildings,
                modifier = if (cropping != null) Modifier.clearAndSetSemantics {} else Modifier,
                // Save stays at the bottom of the page, above the tab bar (S29); no bar while the form is not loaded.
                pinned = if (state.info != null) {
                    {
                        OmniButton(
                            str(K.BRANCH_EDIT_SAVE),
                            onClick = model::save,
                            busy = state.busy,
                            enabled = state.hasChanges() && state.addressesOk() && !state.pick.preparing,
                            modifier = Modifier.testTag("branch-edit-save"),
                            icon = AppIcons.FloppyDisk,
                        )
                    }
                } else null,
            ) {
                if (state.info == null) {
                    val error = state.error
                    if (error == null) {
                        Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                            CircularProgressIndicator(Modifier.testTag("branch-edit-loading"))
                        }
                    } else {
                        Banner(resolveError(error, LocalStrings.current), tone = BannerTone.Danger, modifier = Modifier.testTag("branch-edit-error"))
                        OmniButton(str(K.COMMON_RETRY), onClick = { scope.launch { model.load() } }, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("branch-edit-retry"))
                    }
                } else {
                    Form(model, state, onOpenGallery, onOpenLocation)
                }
            }
            if (cropping != null) {
                CropScreen(
                    image = cropping.image,
                    shape = cropping.purpose.cropShape,
                    onApply = { model.cropApplied(it) },
                    // A picture cropped again is already what it is: no "use the whole picture" (S28).
                    onSkip = if (cropping.recrop) null else ({ model.cropApplied(null) }),
                    onBack = model::cropCancelled,
                )
            }
        }
    }
}

@Composable
private fun Form(model: BranchInfoEditModel, state: BranchInfoEditState, onOpenGallery: () -> Unit, onOpenLocation: (() -> Unit)?) {
    val c = LocalOmniColors.current
    val info = state.info ?: return
    val idle = !state.busy && !state.pick.preparing
    val draft = state.draft
    val bannerAt = rememberFieldTarget()
    // Save is pinned, so the error can be out of view (constraint 18).
    val shownError = state.error ?: state.pick.error
    LaunchedEffect(shownError, state.pick.noCameraTick) { if (shownError != null) bannerAt.reveal() }
    val whatsappAt = rememberFieldTarget()
    val serviceAt = rememberFieldTarget()
    // A tick from before this composition is not a press.
    val seen = remember { state.focusTick }
    LaunchedEffect(state.focusTick) {
        if (state.focusTick > seen) {
            if (BranchPhone.Whatsapp in state.invalidPhones) whatsappAt.reveal(focusIt = true)
            else if (BranchPhone.Service in state.invalidPhones) serviceAt.reveal(focusIt = true)
        }
    }
    shownError?.let {
        Banner(resolveError(it, LocalStrings.current), tone = BannerTone.Danger, modifier = Modifier.fieldTarget(bannerAt).testTag("branch-edit-error"))
    }

    OmniTextField(
        value = draft.addressHe,
        onValueChange = model::setAddressHe,
        label = str(K.BRANCH_EDIT_ADDRESS_HE),
        modifier = Modifier.testTag("branch-edit-address-he"),
        required = true,
        maxLength = ADDRESS_MAX,
        enabled = !state.busy,
    )
    OmniTextField(
        value = draft.addressEn,
        onValueChange = model::setAddressEn,
        label = str(K.BRANCH_EDIT_ADDRESS_EN),
        modifier = Modifier.testTag("branch-edit-address-en"),
        required = true,
        ltr = true,
        maxLength = ADDRESS_MAX,
        enabled = !state.busy,
    )
    PhoneField(model, state, BranchPhone.Whatsapp, K.BRANCH_EDIT_WHATSAPP_PHONE, draft.whatsapp, "branch-edit-whatsapp", whatsappAt)
    PhoneField(model, state, BranchPhone.Service, K.BRANCH_EDIT_SERVICE_PHONE, draft.service, "branch-edit-service", serviceAt)

    val controls = !state.mediaLocked
    val source = rememberPhotoSource(SLOT_BACKGROUND, model::picked, model::noCamera)
    // The source stays here, in the form, not in the pencil's window: a camera result after the window closed still finds it.
    BackgroundPhotoEditor(
        label = str(K.BRANCH_EDIT_BACKGROUND),
        slot = draft.background,
        storedId = info.background?.media_id,
        storedUrl = info.background?.url,
        controls = controls,
        enabled = idle,
        source = source,
        onRemove = model::removeBackground,
        onRecrop = model::recropBackground,
        tag = "branch-edit-background",
    )
    if (!controls) MutedText(str(K.BRANCH_MEDIA_UNAVAILABLE), Modifier.testTag("branch-edit-media-locked"))
    if (state.busy) Text(str(K.MEDIA_UPLOADING), color = c.muted, modifier = Modifier.testTag("branch-edit-uploading"))

    // The gallery and location editors are pages of their own (D413). What is typed here stays in the model while they are open.
    OmniButton(
        str(K.BRANCH_EDIT_GALLERY),
        onClick = onOpenGallery,
        variant = ButtonVariant.Secondary,
        enabled = idle,
        modifier = Modifier.testTag("branch-edit-open-gallery"),
        icon = AppIcons.PencilSimple,
    )
    onOpenLocation?.let {
        OmniButton(
            str(K.BRANCH_EDIT_OPEN_LOCATION),
            onClick = it,
            variant = ButtonVariant.Secondary,
            enabled = idle,
            modifier = Modifier.testTag("branch-edit-open-location"),
            icon = AppIcons.PencilSimple,
        )
    }
}

@Composable
private fun PhoneField(model: BranchInfoEditModel, state: BranchInfoEditState, which: BranchPhone, label: String, value: String, tag: String, target: FieldTarget) {
    OmniTextField(
        value = value,
        onValueChange = { model.setPhone(which, it) },
        label = str(label),
        modifier = Modifier.fieldTarget(target, focusable = true).testTag(tag),
        required = which == BranchPhone.Whatsapp,
        keyboard = KeyboardType.Phone,
        ltr = true,
        error = if (which in state.invalidPhones) str(K.BRANCH_EDIT_PHONE_INVALID) else null,
        enabled = !state.busy,
    )
}
