package dev.omni.pilot.members

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.calendar.longDate
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.strings.formFor
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.LocalDate

/** Copy about [member] uses the member's own form of address (D149, D152). */
@Composable
internal fun about(member: Member, key: String, vararg args: Pair<String, Any>): String =
    Strings.tAbout(formFor(member.form_of_address), key, LocalStrings.current, mapOf(*args))

private val GENDER_KEYS = mapOf(
    "male" to K.GENDER_MALE,
    "female" to K.GENDER_FEMALE,
    "other" to K.GENDER_OTHER,
    "prefer_not_to_say" to K.GENDER_PREFER_NOT_TO_SAY,
)

/**
 * What the member's page says about the person (D467): the gender and the age, and the birth date and the email only when the
 * `Member` the API sent carries them (the API leaves them out for a viewer without the reach, so the screen never decides
 * that). The age is the server's, never worked out here; a date is shown long, never as ISO; the email is plain read-only
 * text, left to right, with no action.
 * Tags: `member-gender`, `member-age`, `member-birth-date`, `member-email`.
 */
@Composable
internal fun MemberFacts(member: Member) {
    val c = LocalOmniColors.current
    val genderKey = member.gender?.let { GENDER_KEYS[it] }
    val birth = member.birth_date?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
    Column {
        if (genderKey != null) Text(str(K.COMMON_LABEL_VALUE, "label" to str(K.DETAILS_GENDER), "value" to str(genderKey)), color = c.text, modifier = Modifier.testTag("member-gender"))
        member.age?.let { Text(str(K.MEMBER_CARD_AGE, "n" to it), color = c.text, modifier = Modifier.testTag("member-age")) }
        if (birth != null) Text(str(K.COMMON_LABEL_VALUE, "label" to str(K.DETAILS_BIRTH_DATE), "value" to longDate(birth)), color = c.text, modifier = Modifier.testTag("member-birth-date"))
        member.email?.let { Text(str(K.COMMON_LABEL_VALUE, "label" to str(K.DETAILS_EMAIL), "value" to isolate(it)), color = c.text, modifier = Modifier.testTag("member-email")) }
    }
}
