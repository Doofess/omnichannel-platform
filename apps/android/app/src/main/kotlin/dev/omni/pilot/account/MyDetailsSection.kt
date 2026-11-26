package dev.omni.pilot.account

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.Gender
import dev.omni.pilot.api.model.DetailsKind
import dev.omni.pilot.api.model.MyDetails
import dev.omni.pilot.ui.AddressDraftSaver
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.HomeAddressFields
import dev.omni.pilot.ui.addressChanged
import dev.omni.pilot.ui.toDraft
import dev.omni.pilot.ui.toValues
import dev.omni.pilot.branch.Avatar
import dev.omni.pilot.calendar.longDate
import dev.omni.pilot.media.RemoteImage
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.theme.LocalOmniColors
import dev.omni.pilot.upload.PictureButtons
import dev.omni.pilot.upload.rememberPhotoSource
import java.time.LocalDate
import kotlinx.coroutines.launch

private fun genderKey(g: Gender) = when (g) {
    Gender.male -> K.GENDER_MALE
    Gender.female -> K.GENDER_FEMALE
    Gender.other -> K.GENDER_OTHER
    Gender.prefer_not_to_say -> K.GENDER_PREFER_NOT_TO_SAY
}

/** One read-only fact: its muted label over its value, as the phone is shown above. */
@Composable
private fun Fact(label: String?, value: String, tag: String) {
    val c = LocalOmniColors.current
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (label != null) MutedText(label)
        Text(value, color = c.text, modifier = Modifier.testTag(tag))
    }
}

/**
 * "My details" in Settings (D467). The names, gender and birth date are read-only text: after the first-sign-in form only staff with
 * permission change them. The email, and for staff the home address, are edited here and saved with `PATCH /me/details`; a staff
 * member's two cannot be emptied, a member's email can. A member changes their photo ([photo]); staff open their own card in the card
 * editor ([cardStaffId] and [onOpenCard]) for the photo and certificates. Tags: `settings-details`, `my-name-he`, `my-name-en`,
 * `my-name-none`, `my-gender`, `my-birth-date`, `my-email`, `my-address`, `my-details-save`, `my-photo`, `my-card`.
 */
@Composable
internal fun MyDetailsSection(
    vm: AccountViewModel,
    details: MyDetails,
    photo: MyPhotoModel?,
    cardStaffId: String?,
    onOpenCard: ((String) -> Unit)?,
    displayName: String,
) {
    val state by vm.state.collectAsState()
    val scope = rememberCoroutineScope()
    val staff = details.kind == DetailsKind.staff
    // The fields start from what is stored and follow it when the account is read again after a save.
    var email by rememberSaveable(details.email) { mutableStateOf(details.email.orEmpty()) }
    val lang = LocalStrings.current.lang
    val stored = details.home_address
    var address by rememberSaveable(stored, lang, stateSaver = AddressDraftSaver) { mutableStateOf(stored.toDraft(lang)) }
    val localities by vm.localities.collectAsState()
    if (staff) LaunchedEffect(vm) { vm.loadLocalities() }
    val changed = email.trim() != details.email.orEmpty() || (staff && addressChanged(address, stored.toValues()))

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SectionHeading(str(K.ACCOUNT_DETAILS), "settings-details")
        if (photo != null) MyPhoto(photo, displayName.ifBlank { details.name_he ?: details.name_en.orEmpty() })

        if (details.name_he == null && details.name_en == null) {
            Fact(null, str(K.PERSON_NO_NAME), "my-name-none")
        } else {
            details.name_he?.let { Fact(str(K.NAMES_HE), it, "my-name-he") }
            details.name_en?.let { Fact(str(K.NAMES_EN), it, "my-name-en") }
        }
        details.gender?.let { Fact(str(K.DETAILS_GENDER), str(genderKey(it)), "my-gender") }
        details.birth_date?.let { iso ->
            val day = runCatching { LocalDate.parse(iso) }.getOrNull()
            if (day != null) Fact(str(K.DETAILS_BIRTH_DATE), longDate(day), "my-birth-date")
        }

        val errors = state.fieldErrors
        OmniTextField(
            value = email,
            onValueChange = { email = it.take(dev.omni.pilot.ui.PersonDetails.EMAIL_MAX + 1); vm.editedContact() },
            label = str(K.DETAILS_EMAIL),
            modifier = Modifier.testTag("my-email"),
            keyboard = KeyboardType.Email,
            ltr = true,
            error = errors["email"]?.let { str(it) },
            enabled = !state.busy,
        )
        if (!staff) MutedText(str(K.DETAILS_EMAIL_HELP))
        if (staff) {
            HomeAddressFields(
                draft = address,
                localities = localities,
                onChange = { address = it; vm.editedContact() },
                errors = errors,
                enabled = !state.busy,
                tag = "my-address",
            )
        }
        OmniButton(
            str(K.CARD_EDIT_SAVE),
            onClick = { scope.launch { vm.saveContact(email, address) } },
            busy = state.busy,
            enabled = changed,
            modifier = Modifier.testTag("my-details-save"),
            icon = AppIcons.FloppyDisk,
        )
        if (cardStaffId != null && onOpenCard != null) {
            OmniButton(
                str(K.ACCOUNT_PHOTO_AND_CERTIFICATES),
                onClick = { onOpenCard(cardStaffId) },
                variant = ButtonVariant.Secondary,
                modifier = Modifier.testTag("my-card"),
            )
        }
    }
}

/** The member's round photo (the stored one, or the initials) with choose, take and, while there is one, remove under it. */
@Composable
private fun MyPhoto(model: MyPhotoModel, name: String) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val st by model.state.collectAsState()
    LaunchedEffect(model) { model.load() }
    val source = rememberPhotoSource(MyPhotoModel.SLOT, { _, uri -> model.photoPicked(uri) }, model::noCamera)
    val stored = st.photo
    Column(Modifier.fillMaxWidth().testTag("my-photo"), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        st.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("my-photo-error")) }
        Box(Modifier.size(96.dp).clip(CircleShape).background(c.border).testTag("my-photo-preview"), contentAlignment = Alignment.Center) {
            // The signed link changes at every read; its path is the file, so a new photo is a new picture and the same one stays cached.
            RemoteImage(
                mediaId = stored?.url?.substringBefore('?'),
                url = stored?.url,
                smallUrl = stored?.small_url,
                contentDescription = null,
                modifier = Modifier.matchParentSize(),
                targetPx = 288,
                fallback = { Avatar(name, 96.dp) },
            )
        }
        PictureButtons(source, enabled = !st.busy && !st.preparing, onRemove = if (stored != null) model::remove else null, modifier = Modifier.fillMaxWidth())
    }
}
