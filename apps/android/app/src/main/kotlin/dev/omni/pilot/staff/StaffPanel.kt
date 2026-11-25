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
import dev.omni.pilot.ui.EditButton
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.RoleLine
import dev.omni.pilot.ui.formatPhone
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.pressable
import dev.omni.pilot.ui.theme.LocalOmniColors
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
 * The eleven read-only fields of the open card (S06, D512), each a muted label over plain text that can be selected, in this order:
 * access, roles, phone, both names, gender, birth date, start date, home address, email, branches. An empty value shows
 * `staff.emptyValue`. Tags: `staff-field-access`, `-roles`, `-phone`, `-name-he`, `-name-en`, `-gender`, `-birth`, `-started`,
 * `-address`, `-email`, `-branches`.
 */
@Composable
internal fun StaffFields(row: StaffRow) {
    val c = LocalOmniColors.current
    val lang = LocalStrings.current.lang
    val empty = str(K.STAFF_EMPTY_VALUE)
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
    SelectionContainer {
        Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Field("staff-field-access", str(K.STAFF_ACCESS_LABEL)) {
                Text(
                    when (row.access) {
                        StaffRowAccess.ON -> str(K.STAFF_ACCESS_ON_VALUE)
                        StaffRowAccess.OFF -> str(K.STAFF_ACCESS_OFF_TAG)
                        else -> empty
                    },
                    color = c.text,
                )
            }
            Field("staff-field-roles", str(K.STAFF_ROLES)) {
                RoleLine(sortRoles(row.roles).map { it to roleLabel(it) }, c.text, LocalTextStyle.current, Modifier.fillMaxWidth())
            }
            Field("staff-field-phone", str(K.STAFF_PHONE)) { Value(row.phone_e164?.let { isolate(formatPhone(it)) }, empty) }
            Field("staff-field-name-he", str(K.NAMES_HE)) { Value(row.name_he, empty) }
            Field("staff-field-name-en", str(K.NAMES_EN)) { Value(row.name_en, empty) }
            Field("staff-field-gender", str(K.DETAILS_GENDER)) { Value(gender, empty) }
            Field("staff-field-birth", str(K.DETAILS_BIRTH_DATE)) { Value(birth, empty) }
            Field("staff-field-started", str(K.STAFF_STARTED_ON)) { Value(started, empty) }
            Field("staff-field-address", str(K.DETAILS_HOME_ADDRESS)) { Value(addressLine(row.home_address, lang), empty) }
            Field("staff-field-email", str(K.DETAILS_EMAIL)) { Value(row.email?.takeIf { it.isNotBlank() }?.let { isolate(it) }, empty) }
            Field("staff-field-branches", str(K.STAFF_BRANCHES)) { Value(branches, empty) }
        }
    }
}

/** One field: its muted label over its value. */
@Composable
private fun Field(tag: String, label: String, value: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().testTag(tag), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        MutedText(label)
        value()
    }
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
