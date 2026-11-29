package dev.omni.pilot.onboarding

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.activity.compose.BackHandler
import dev.omni.pilot.branch.Avatar
import dev.omni.pilot.branch.edit.CERTIFICATE_TITLE_MAX
import dev.omni.pilot.branch.edit.PictureSlot
import dev.omni.pilot.members.ChoiceChip
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.HomeAddressFields
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.NameFields
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.NameRule
import dev.omni.pilot.ui.joinName
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.RequiredLabel
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.BirthDateField
import dev.omni.pilot.ui.theme.LocalOmniColors
import dev.omni.pilot.upload.CropScreen
import dev.omni.pilot.upload.PictureButtons
import dev.omni.pilot.upload.cropShape
import dev.omni.pilot.upload.rememberPdfSource
import dev.omni.pilot.upload.rememberPhotoSource

private const val CERTIFICATE_SLOT = "details-certificate"

/** The gender chips, in the order the form lists them: the wire value and its catalog key. */
private val GENDER_CHIPS = listOf(
    "male" to K.GENDER_MALE,
    "female" to K.GENDER_FEMALE,
    "other" to K.GENDER_OTHER,
    "prefer_not_to_say" to K.GENDER_PREFER_NOT_TO_SAY,
)

/**
 * S-08, the first-sign-in details form (D464). From the top: the round photo (optional), the names, gender as four chips, the birth
 * date, the email, and for staff the home address and certificates; then Save. Hebrew copy reads in the form of the chosen gender,
 * the slash form until one is chosen. A field the account confirmed once is shown read-only (D467). While a pick waits for its crop,
 * [CropScreen] covers the form. Android's back is swallowed while a Save is out. Tags: `details-photo`, `details-name-first-he`,
 * `details-name-last-he`, `details-name-first-en`, `details-name-last-en`, `details-gender-<value>`, `details-birth-date`, `details-email`, `details-address` (the block; `-country`, `-city`, `-city-option-<code>`, `-city-none`, `-street`, `-house`), `details-certificates`,
 * `details-save`, `details-error`, `sign-out`.
 */
@Composable
fun DetailsFormScreen(model: DetailsFormModel, onSignOut: () -> Unit, modifier: Modifier = Modifier) {
    val state by model.state.collectAsState()
    val ctx = LocalStrings.current
    BackHandler(enabled = state.busy) {}
    val cropping = state.cropping
    // The copy reads in the person's own form as soon as the gender is chosen (English has no forms).
    CompositionLocalProvider(LocalStrings provides ctx.copy(form = state.form)) {
        Box(modifier.fillMaxSize()) {
            Screen(
                title = str(K.DETAILS_TITLE),
                icon = AppIcons.IdentificationCard,
                modifier = if (cropping != null) Modifier.clearAndSetSemantics {} else Modifier,
            ) {
                Form(model, state, onSignOut)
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
private fun ColumnScope.Form(model: DetailsFormModel, state: DetailsState, onSignOut: () -> Unit) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    // A saved form waiting for its reread is frozen like a busy one; only Save (the reread) and sign-out stay live.
    val frozen = state.busy || state.saved
    val idle = !frozen && !state.preparing
    MutedText(str(K.DETAILS_SUBTITLE))
    state.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("details-error")) }

    PhotoPicker(model, state, idle)

    // Names: the Hebrew first and last name, then the English. A member needs one language, staff both; a locked language shows both its parts read-only.
    val e = state.errors
    NameFields(
        prefix = "details-name",
        draft = state.names,
        errors = { state.nameErrors[it] },
        missing = "names" in e,
        onChange = model::setName,
        heEnabled = !state.isLocked("name_he") && !frozen,
        enEnabled = !state.isLocked("name_en") && !frozen,
        // Staff give both names, so "fill in at least one of the two" would mislead them.
        hint = !state.staff,
        rule = if (state.staff) NameRule.Both else NameRule.OneOf,
    )

    Column(Modifier.testTag("details-gender"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        RequiredLabel(str(K.DETAILS_GENDER), required = !state.isLocked("gender") && !frozen)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val enabled = !state.isLocked("gender") && !frozen
            for ((value, key) in GENDER_CHIPS) {
                ChoiceChip(str(key), selected = state.gender == value, tag = "details-gender-$value", enabled = enabled) { model.setGender(value) }
            }
        }
        e["gender"]?.let { Text(str(it), color = c.danger, modifier = Modifier.testTag("details-gender-error")) }
    }

    BirthDateField(
        value = state.birthDate,
        onValueChange = model::setBirthDate,
        label = str(K.DETAILS_BIRTH_DATE),
        modifier = Modifier.testTag("details-birth-date"),
        error = e["birth_date"]?.let { str(it) },
        enabled = !state.isLocked("birth_date") && !frozen,
        required = !state.isLocked("birth_date"),
    )

    OmniTextField(
        value = state.email,
        onValueChange = model::setEmail,
        label = str(K.DETAILS_EMAIL),
        modifier = Modifier.testTag("details-email"),
        keyboard = KeyboardType.Email,
        ltr = true,
        error = e["email"]?.let { str(it) },
        enabled = !frozen,
        required = state.staff,
    )
    MutedText(str(K.DETAILS_EMAIL_HELP))

    if (state.staff) {
        // The list of localities loads once while the form shows; a failed load leaves the fields usable and the form's own error shows.
        LaunchedEffect(model) { model.loadLocalities() }
        HomeAddressFields(
            draft = state.address,
            localities = state.localities,
            onChange = model::setAddress,
            errors = e,
            enabled = !frozen,
            tag = "details-address",
        )
        Certificates(model, state, idle)
    }

    OmniButton(
        str(K.DETAILS_SAVE),
        onClick = model::save,
        busy = state.busy,
        enabled = !state.preparing,
        modifier = Modifier.testTag("details-save"),
    )
    OmniButton(str(K.ACCOUNT_SIGN_OUT), onClick = onSignOut, variant = ButtonVariant.Quiet, enabled = !state.busy, modifier = Modifier.testTag("sign-out"))
}

/** The round photo frame with choose, take and remove under it, and "optional" under that. */
@Composable
private fun PhotoPicker(model: DetailsFormModel, state: DetailsState, idle: Boolean) {
    val c = LocalOmniColors.current
    val source = rememberPhotoSource(DetailsFormModel.SLOT, { _, uri -> model.photoPicked(uri) }, model::noCamera)
    val slot = state.photo
    val frozen = state.busy || state.saved
    Column(Modifier.fillMaxWidth().testTag("details-photo"), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        RequiredLabel(str(K.CARD_EDIT_PHOTO), required = state.photoRequired && !frozen)
        Box(Modifier.size(112.dp).clip(CircleShape).background(c.border).testTag("details-photo-preview"), contentAlignment = Alignment.Center) {
            val thumb = (slot as? PictureSlot.New)?.thumb
            val typedName = joinName(state.names.firstHe, state.names.lastHe) ?: joinName(state.names.firstEn, state.names.lastEn)
            when {
                thumb != null -> Image(thumb, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize())
                state.preparing -> CircularProgressIndicator(Modifier.size(32.dp), color = c.text)
                typedName != null -> Avatar(typedName, 112.dp)
                else -> Icon(AppIcons.User, contentDescription = null, tint = c.muted, modifier = Modifier.size(56.dp))
            }
        }
        PictureButtons(source, enabled = idle, onRemove = if (slot is PictureSlot.New) model::removePhoto else null, modifier = Modifier.fillMaxWidth())
        state.errors["photo"]?.let { Text(str(it), color = c.danger, modifier = Modifier.testTag("details-photo-error")) }
        if (!state.photoRequired) MutedText(str(K.DETAILS_OPTIONAL))
    }
}

/** Staff's optional certificates: the ones added so far, and one more being added (photo or PDF, then a title). */
@Composable
private fun Certificates(model: DetailsFormModel, state: DetailsState, idle: Boolean) {
    val c = LocalOmniColors.current
    var adding by rememberSaveable { mutableStateOf(false) }
    val photoSource = rememberPhotoSource(CERTIFICATE_SLOT, { _, uri -> model.certificatePicked(uri, pdf = false) }, model::noCamera)
    val pdfSource = rememberPdfSource { uri -> model.certificatePicked(uri, pdf = true) }
    val draft = state.certificateDraft
    Column(Modifier.fillMaxWidth().testTag("details-certificates"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(str(K.DETAILS_CERTIFICATES), style = MaterialTheme.typography.titleMedium, color = c.text)
        MutedText(str(K.DETAILS_OPTIONAL))
        state.certificates.forEachIndexed { i, cert ->
            // The button fills the width it is given, so it sits in a row of its own: beside the title it would leave the title no width.
            Column(Modifier.fillMaxWidth().testTag("details-certificate-$i"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    val thumb = cert.thumb
                    if (thumb != null) Image(thumb, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.size(48.dp).clip(RoundedCornerShape(8.dp)))
                    Text(cert.title, color = c.text, modifier = Modifier.weight(1f).testTag("details-certificate-title-$i"))
                }
                OmniButton(str(K.MEDIA_REMOVE), onClick = { model.removeCertificate(i) }, variant = ButtonVariant.Quiet, enabled = idle, modifier = Modifier.testTag("details-certificate-remove-$i"))
            }
        }
        if (!adding) {
            OmniButton(str(K.CERTIFICATE_ADD), onClick = { adding = true }, variant = ButtonVariant.Secondary, enabled = idle, modifier = Modifier.testTag("details-certificate-add"))
        } else {
            Text(str(K.CERTIFICATE_FROM_PHOTO), style = MaterialTheme.typography.titleMedium, color = c.text)
            PictureButtons(photoSource, enabled = idle, onRemove = null)
            OmniButton(str(K.CERTIFICATE_FROM_PDF), onClick = pdfSource, variant = ButtonVariant.Secondary, enabled = idle, modifier = Modifier.testTag("details-certificate-pdf"))
            val thumb = draft?.thumb
            if (draft?.prepared != null) {
                if (thumb != null) {
                    Image(thumb, contentDescription = null, contentScale = ContentScale.Fit, modifier = Modifier.fillMaxWidth().heightIn(max = 200.dp).clip(RoundedCornerShape(12.dp)).testTag("details-certificate-preview"))
                }
                OmniTextField(
                    value = draft.title,
                    onValueChange = model::certificateTitle,
                    label = str(K.CERTIFICATE_TITLE_LABEL),
                    modifier = Modifier.testTag("details-certificate-title"),
                    maxLength = CERTIFICATE_TITLE_MAX,
                    enabled = !state.busy,
                )
                OmniButton(
                    str(K.CERTIFICATE_ADD),
                    onClick = { model.addCertificate(); adding = false },
                    enabled = draft.title.isNotBlank() && idle,
                    modifier = Modifier.testTag("details-certificate-confirm"),
                )
            }
            OmniButton(
                str(K.COMMON_CANCEL),
                onClick = { model.certificateCancel(); adding = false },
                variant = ButtonVariant.Quiet,
                enabled = !state.busy,
                modifier = Modifier.testTag("details-certificate-cancel"),
            )
        }
    }
}
