package dev.omni.pilot.staff

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.omni.pilot.api.model.HomeAddress
import dev.omni.pilot.api.model.StaffRow
import dev.omni.pilot.api.model.StaffRowAccess
import dev.omni.pilot.api.model.StaffRowPhoto
import dev.omni.pilot.branch.Avatar
import dev.omni.pilot.calendar.longDate
import dev.omni.pilot.media.RemoteImage
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.EditButton
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.RoleLine
import dev.omni.pilot.ui.formatPhone
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.pressable
import dev.omni.pilot.ui.theme.LocalOmniColors
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.KeyboardType
import dev.omni.pilot.api.model.Locality
import dev.omni.pilot.members.EditNamesModel
import dev.omni.pilot.members.EditNamesState
import dev.omni.pilot.members.GenderField
import dev.omni.pilot.members.NamesSubject
import dev.omni.pilot.members.StartedOnField
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.BirthDateField
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.HomeAddressFields
import dev.omni.pilot.ui.NamePart
import dev.omni.pilot.ui.NamePartField
import dev.omni.pilot.ui.NameRule
import dev.omni.pilot.ui.NamesMissingLine
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.OmniPhoneField
import dev.omni.pilot.ui.partRequired
import kotlinx.coroutines.flow.MutableStateFlow
import java.time.LocalDate

/**
 * The open staff card's top (S06, D512): the heading, which is the one tap target that collapses the card (the name line, the
 * roles with the tenure and the round 96 dp photo in the top middle, never the phone), with the corner pencil beside it, not inside it,
 * for a viewer who may edit the person ([canEdit]; pressing it calls [onEdit]). Tags: `staff-panel-head`, `staff-panel-photo`, `staff-edit`.
 */
@Composable
internal fun StaffPanelHead(
    row: StaffRow,
    own: Boolean,
    off: Boolean,
    tenureWords: String?,
    photo: StaffRowPhoto?,
    canEdit: Boolean,
    onEdit: () -> Unit,
    onCollapse: () -> Unit,
    onPhotoExpired: () -> Unit,
) {
    val c = LocalOmniColors.current
    val ink = if (off) c.muted else c.text
    Box(Modifier.fillMaxWidth()) {
        Column(
            Modifier.fillMaxWidth().testTag("staff-panel-head").pressable(onCollapse).semantics { collapse { onCollapse(); true } }.padding(12.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            // Decorative: the name below already says who this is. An inactive person's picture is dimmed with the text (D499).
            Box(Modifier.size(96.dp).alpha(if (off) 0.6f else 1f).clip(CircleShape).testTag("staff-panel-photo")) {
                RemoteImage(
                    mediaId = photo?.media_id,
                    url = photo?.url,
                    smallUrl = photo?.small_url,
                    contentDescription = null,
                    modifier = Modifier.fillMaxSize(),
                    targetPx = 288,
                    fallback = { Avatar(row.display_name, 96.dp) },
                    onExpired = onPhotoExpired,
                )
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically) {
                Text(str(K.STAFF_NUMBER, "number" to row.staff_number), color = ink, fontWeight = FontWeight.Bold)
                Text(row.display_name + if (own) " " + str(K.STAFF_YOU) else "", color = ink)
                if (off) {
                    Text(
                        str(K.STAFF_ACCESS_OFF_TAG), color = c.text, fontSize = 12.sp,
                        modifier = Modifier.background(c.border, RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 2.dp).testTag("staff-access-tag"),
                    )
                }
            }
            RoleLine(sortRoles(row.roles).map { it to roleLabel(it) }, ink, LocalTextStyle.current, Modifier.fillMaxWidth(), merge = false, trailing = tenureWords)
        }
        if (canEdit) {
            EditButton(str(K.DETAILS_EDIT), onClick = onEdit, modifier = Modifier.align(Alignment.TopEnd).padding(8.dp).testTag("staff-edit"))
        }
    }
}

/**
 * What the viewer may do from edit mode besides typing (S06, D512): each opens today's window and takes effect when confirmed
 * there, not by Save. A null callback leaves the control out (no permission, the own row, a person ranked above the viewer).
 * [accessError] is the errorRef of a refused access write, shown inside the card next to the switch; it is set only on the card of
 * the person the refusal is about.
 */
internal class EditControls(
    val onRoles: (() -> Unit)?,
    val onAccess: ((Boolean) -> Unit)?,
    val accessBusy: Boolean,
    val accessError: String?,
    val onRevoke: (() -> Unit)?,
)

/**
 * The card in edit mode: the form (held by the screen), whether the email and the address are part of it, whether the phone is an input
 * ([phone]: the viewer may change this person's number, S07), the cities and the controls.
 */
internal class EditUi(
    val form: EditNamesModel,
    val contact: Boolean,
    val phone: Boolean,
    val localities: List<Locality>?,
    val controls: EditControls,
    val onCancel: () -> Unit,
)

private val NO_STATE = MutableStateFlow(EditNamesState())

/**
 * The eleven fields of the open card (S06, D512), each a muted label over its value, in this order: access, roles, phone, both
 * names, gender, birth date, start date, home address, email, branches. In the read view ([edit] null) the values are plain text
 * that can be selected and an empty one shows `staff.emptyValue`. In edit mode both names, gender, birth date and start date
 * (and, for another person, the home address and the email) become inputs inside the same field node, under the input's own
 * label; phone and branches stay text; the guarded controls sit in the field they belong to.
 * Tags: `staff-field-access`, `-roles`, `-phone`, `-name-he`, `-name-en`, `-gender`, `-birth`, `-started`, `-address`, `-email`,
 * `-branches`; in edit mode `edit-names-first-he`, `edit-names-last-he`, `edit-names-first-en`, `edit-names-last-en`, `names-missing`, `edit-details-gender-<value>`,
 * `edit-details-birth-date`, `details-started-on`, `staff-address` (and its parts), `staff-email`, `staff-roles`,
 * `staff-access-switch`, `staff-access-error`, `staff-revoke-sessions`; and, for a viewer who may change the number, `staff-phone` (the
 * input, left to right, in place of the phone text). `staff-unverified` is the tag by the phone of a number not verified yet. A row whose
 * details are hidden from the viewer (D516) draws no birth date, home address or email field.
 */
@Composable
internal fun StaffFields(row: StaffRow, edit: EditUi? = null) {
    val c = LocalOmniColors.current
    val lang = LocalStrings.current.lang
    val ctx = LocalStrings.current
    val empty = str(K.STAFF_EMPTY_VALUE)
    val s by (edit?.form?.state ?: NO_STATE).collectAsState()
    val editing = edit != null
    val controls = edit?.controls
    val gender = when (row.gender) {
        "male" -> str(K.GENDER_MALE)
        "female" -> str(K.GENDER_FEMALE)
        "other" -> str(K.GENDER_OTHER)
        "prefer_not_to_say" -> str(K.GENDER_PREFER_NOT_TO_SAY)
        else -> null
    }
    val birth = row.birth_date?.let { runCatching { LocalDate.parse(it) }.getOrNull() }?.let { longDate(it) }
    val started = row.started_on?.let { runCatching { LocalDate.parse(it) }.getOrNull() }?.let { longDate(it) }
    val branches = remember(row.branches, lang) {
        row.branches?.map { b -> if (lang == Lang.en) b.name_en?.takeIf { it.isNotBlank() } ?: b.name_he else b.name_he }?.joinToString(", ")
    }
    val fields: @Composable () -> Unit = {
        Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            val switch = controls?.onAccess != null
            Field("staff-field-access", if (switch) null else str(K.STAFF_ACCESS_LABEL)) {
                if (switch) {
                    AccessSwitch(on = row.access != StaffRowAccess.OFF, busy = controls!!.accessBusy, onChange = controls.onAccess!!)
                } else {
                    Selectable(editing) {
                        Text(
                            when (row.access) {
                                StaffRowAccess.ON -> str(K.STAFF_ACCESS_ON_VALUE)
                                StaffRowAccess.OFF -> str(K.STAFF_ACCESS_OFF_TAG)
                                else -> empty
                            },
                            color = c.text,
                        )
                    }
                }
                controls?.accessError?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("staff-access-error")) }
                controls?.onRevoke?.let { OmniButton(str(K.SESSIONS_REVOKE), onClick = it, variant = ButtonVariant.Quiet, modifier = Modifier.fillMaxWidth().testTag("staff-revoke-sessions")) }
            }
            Field("staff-field-roles", str(K.STAFF_ROLES)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.weight(1f)) { RoleLine(sortRoles(row.roles).map { it to roleLabel(it) }, c.text, LocalTextStyle.current, Modifier.fillMaxWidth()) }
                    controls?.onRoles?.let { EditButton(str(K.STAFF_CHANGE_ROLES), onClick = it, modifier = Modifier.testTag("staff-roles")) }
                }
            }
            val phoneInput = edit?.phone == true
            Field("staff-field-phone", if (phoneInput) null else str(K.STAFF_PHONE)) {
                if (phoneInput) {
                    OmniPhoneField(
                        value = s.phone, onValueChange = edit!!.form::setPhone, label = str(K.STAFF_PHONE), modifier = Modifier.testTag("staff-phone"),
                        error = s.phoneError?.let { resolveError(it, ctx) }, enabled = !s.busy,
                    )
                } else {
                    Selectable(editing) { Value(row.phone_e164?.let { isolate(formatPhone(it)) }, empty) }
                }
                if (row.phone_verified == false) UnverifiedTag()
            }
            // D516: a person ranked above the viewer comes without email, home address and birth date; those fields are not drawn at all.
            val hidden = row.details_hidden == true
            if (edit != null) {
                val form = edit.form
                Field("staff-field-name-he", null) {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        for (p in listOf(NamePart.FirstHe, NamePart.LastHe)) {
                            NamePartField("edit-names", p, s.names[p], { form.setName(p, it) }, s.nameErrors[p], enabled = !s.busy, required = partRequired(NameRule.OneOf, s.names, p))
                        }
                    }
                }
                Field("staff-field-name-en", null) {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        for (p in listOf(NamePart.FirstEn, NamePart.LastEn)) {
                            NamePartField("edit-names", p, s.names[p], { form.setName(p, it) }, s.nameErrors[p], enabled = !s.busy, required = partRequired(NameRule.OneOf, s.names, p))
                        }
                    }
                    if (s.missing) NamesMissingLine()
                }
                Field("staff-field-gender", null) { GenderField("edit-details", s.gender, form::setGender, enabled = !s.busy) }
                if (!hidden) Field("staff-field-birth", null) {
                    BirthDateField(
                        value = s.birthDate, onValueChange = form::setBirthDate, label = str(K.DETAILS_BIRTH_DATE),
                        modifier = Modifier.testTag("edit-details-birth-date"), error = s.birthError?.let { str(it) }, enabled = !s.busy,
                    )
                }
                Field("staff-field-started", null) {
                    StartedOnField(s.startedOn, form::setStartedOn, Modifier.testTag("details-started-on"), s.startedError?.let { str(it) }, enabled = !s.busy)
                }
                if (hidden) {
                    // Nothing: the three fields of a hidden row are left out.
                } else if (edit.contact) {
                    Field("staff-field-address", null) {
                        HomeAddressFields(
                            draft = s.address, localities = edit.localities, onChange = form::setAddress,
                            errors = s.addressErrors, enabled = !s.busy, tag = "staff-address",
                        )
                    }
                    Field("staff-field-email", null) {
                        OmniTextField(
                            value = s.email, onValueChange = form::setEmail, label = str(K.DETAILS_EMAIL), modifier = Modifier.testTag("staff-email"),
                            keyboard = KeyboardType.Email, ltr = true, error = s.emailError?.let { str(it) }, enabled = !s.busy,
                        )
                    }
                } else {
                    Field("staff-field-address", str(K.DETAILS_HOME_ADDRESS)) { Selectable(true) { Value(addressLine(row.home_address, lang), empty) } }
                    Field("staff-field-email", str(K.DETAILS_EMAIL)) { Selectable(true) { Value(row.email?.takeIf { it.isNotBlank() }?.let { isolate(it) }, empty) } }
                }
            } else {
                Field("staff-field-name-he", str(K.NAMES_HE)) { Value(row.name_he, empty) }
                Field("staff-field-name-en", str(K.NAMES_EN)) { Value(row.name_en, empty) }
                Field("staff-field-gender", str(K.DETAILS_GENDER)) { Value(gender, empty) }
                if (!hidden) Field("staff-field-birth", str(K.DETAILS_BIRTH_DATE)) { Value(birth, empty) }
                Field("staff-field-started", str(K.STAFF_STARTED_ON)) { Value(started, empty) }
                if (!hidden) Field("staff-field-address", str(K.DETAILS_HOME_ADDRESS)) { Value(addressLine(row.home_address, lang), empty) }
                if (!hidden) Field("staff-field-email", str(K.DETAILS_EMAIL)) { Value(row.email?.takeIf { it.isNotBlank() }?.let { isolate(it) }, empty) }
            }
            Field("staff-field-branches", str(K.STAFF_BRANCHES)) { Selectable(editing) { Value(branches, empty) } }
        }
    }
    // The read view is one selection area; in edit mode only the text values are, so an input never fights it for focus.
    if (edit == null) SelectionContainer { fields() } else fields()
}

/**
 * Save and Cancel at the bottom of the card in edit mode (S06, D512), under the failure of the last save. Save is the primary
 * button and stays disabled until a typed value differs from [row]. Tags: `staff-edit-error`, `staff-cancel`, `staff-save`.
 */
@Composable
internal fun StaffEditFoot(row: StaffRow, edit: EditUi) {
    val s by edit.form.state.collectAsState()
    val ctx = LocalStrings.current
    val dirty = edit.form.isDirty(s, NamesSubject.Staff(row))
    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        s.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("staff-edit-error")) }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OmniButton(str(K.COMMON_CANCEL), onClick = edit.onCancel, variant = ButtonVariant.Secondary, enabled = !s.busy, modifier = Modifier.weight(1f).testTag("staff-cancel"))
            OmniButton(str(K.CARD_EDIT_SAVE), onClick = edit.form::submit, busy = s.busy, enabled = dirty && !s.busy, modifier = Modifier.weight(1f).testTag("staff-save"), icon = AppIcons.FloppyDisk)
        }
    }
}

/**
 * The "not verified" tag (D513c): the person was added and never signed in, or the number was changed and not verified since. The same
 * small round tag as `staff-access-tag`, in the text colour on the border colour (never yellow text on white). Tag: `staff-unverified`.
 */
@Composable
internal fun UnverifiedTag() {
    val c = LocalOmniColors.current
    Text(
        str(K.STAFF_UNVERIFIED), color = c.text, fontSize = 12.sp,
        modifier = Modifier.background(c.border, RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 2.dp).testTag("staff-unverified"),
    )
}

/** The switch of the access field (D499): the whole row is the touch target and turns access off or on. Tag: `staff-access-switch`. */
@Composable
private fun AccessSwitch(on: Boolean, busy: Boolean, onChange: (Boolean) -> Unit) {
    val c = LocalOmniColors.current
    Row(
        Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp)
            .toggleable(value = on, enabled = !busy, role = Role.Switch, onValueChange = onChange)
            .testTag("staff-access-switch"),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(str(K.STAFF_ACCESS_LABEL), color = c.text, modifier = Modifier.weight(1f))
        Switch(
            checked = on,
            onCheckedChange = null,
            enabled = !busy,
            colors = SwitchDefaults.colors(
                checkedThumbColor = c.onAccent, checkedTrackColor = c.accent,
                uncheckedThumbColor = c.muted, uncheckedTrackColor = c.bg, uncheckedBorderColor = c.border,
            ),
        )
    }
}

/** One field: its muted [label] (null where the input draws its own) over its content. */
@Composable
private fun Field(tag: String, label: String?, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().testTag(tag), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        if (label != null) MutedText(label)
        content()
    }
}

/** Text that can be selected on its own, in edit mode, where the card is not one selection area. */
@Composable
private fun Selectable(on: Boolean, content: @Composable () -> Unit) {
    if (on) SelectionContainer { content() } else content()
}

@Composable
private fun Value(text: String?, empty: String) {
    Text(text?.takeIf { it.isNotBlank() } ?: empty, color = LocalOmniColors.current.text)
}

/** Street and house number, then the city in the reader's language, as one line; null when nothing is stored. */
private fun addressLine(a: HomeAddress?, lang: Lang): String? {
    if (a == null) return null
    val street = listOfNotNull(a.street?.trim()?.takeIf { it.isNotEmpty() }, a.house_number?.trim()?.takeIf { it.isNotEmpty() }).joinToString(" ")
    val city = (if (lang == Lang.en) a.city_en?.takeIf { it.isNotBlank() } ?: a.city_he else a.city_he)?.trim()?.takeIf { it.isNotEmpty() }
    return listOfNotNull(street.takeIf { it.isNotEmpty() }, city).joinToString(", ").takeIf { it.isNotEmpty() }
}
