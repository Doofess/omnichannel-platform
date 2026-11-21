package dev.omni.pilot.members

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.MemberCredit
import dev.omni.pilot.media.RemoteImage
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.PersonDetails
import dev.omni.pilot.ui.formatPhone
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.theme.LocalOmniColors

private fun MemberCredit?.credit(): PersonDetails.Credit? = this?.let { PersonDetails.Credit(it.available, it.expired_unused, it.bought) }

/**
 * One row of the Members list (D471): the round photo on the start side (the user icon when there is none), then the name (it takes
 * the width the badge and the icon leave), the activity badge (in the member's own form of address) and the gender icon (male and
 * female only), the phone on its own line under the name, then the age and the workout line. The line comes from [PersonDetails.workoutLine]; a part that needs renewing is bold and in
 * the danger tone, so it never stands out by colour alone (D143). A receptionist's member carries no credit, so the line is
 * left out. [onPhotoExpired] says the picture's link no longer loads (the list reads the links again).
 * Tags: `member-card-<id>`, `member-card-photo`, `member-card-photo-icon`, `member-card-badge`, `member-card-gender-male|female`,
 * `member-card-name`, `member-card-phone`, `member-card-age`, `member-card-workouts`.
 */
@Composable
fun MemberCard(member: Member, photo: PhotoRef?, onClick: () -> Unit, modifier: Modifier = Modifier, onPhotoExpired: () -> Unit = {}) {
    val c = LocalOmniColors.current
    val parts = PersonDetails.workoutLine(member.credit.credit(), member.couples_credit.credit())
    val gender = member.gender?.takeIf { it == "male" || it == "female" }
    Surface(
        modifier = modifier.fillMaxWidth().defaultMinSize(minHeight = 56.dp).clickable(role = Role.Button, onClick = onClick).testTag("member-card-${member.id}"),
        shape = RoundedCornerShape(12.dp),
        color = c.surface,
        border = BorderStroke(2.dp, c.border),
    ) {
        Row(Modifier.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(44.dp).clip(CircleShape).background(c.border).testTag("member-card-photo"), contentAlignment = Alignment.Center) {
                // The signed link changes at every read; its path is the file, so the same picture stays cached.
                RemoteImage(
                    mediaId = photo?.url?.let { "${member.id}:${it.substringBefore('?')}" },
                    url = photo?.url,
                    smallUrl = photo?.smallUrl,
                    contentDescription = null,
                    modifier = Modifier.matchParentSize(),
                    targetPx = 132,
                    onExpired = onPhotoExpired,
                    fallback = { Icon(AppIcons.User, contentDescription = null, tint = c.muted, modifier = Modifier.size(24.dp).testTag("member-card-photo-icon")) },
                )
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                // The name takes what the badge and the icon leave and is cut with an ellipsis only when it truly does not fit.
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(member.display_name, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f).testTag("member-card-name"))
                    StatusBadge(member, tag = "member-card-badge")
                    if (gender != null) {
                        Icon(
                            if (gender == "male") AppIcons.GenderMale else AppIcons.GenderFemale,
                            contentDescription = str(if (gender == "male") K.GENDER_MALE else K.GENDER_FEMALE),
                            tint = c.text,
                            modifier = Modifier.size(18.dp).testTag("member-card-gender-$gender"),
                        )
                    }
                }
                Text(isolate(formatPhone(member.phone_e164)), color = c.text, style = MaterialTheme.typography.bodyMedium, maxLines = 1, modifier = Modifier.testTag("member-card-phone"))
                if (member.age != null || parts.isNotEmpty()) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        member.age?.let { Text(str(K.MEMBER_CARD_AGE, "n" to it), color = c.muted, modifier = Modifier.testTag("member-card-age")) }
                        if (member.age != null && parts.isNotEmpty()) Text("·", color = c.muted, modifier = Modifier.clearAndSetSemantics {})
                        if (parts.isNotEmpty()) {
                            val line = workoutText(parts)
                            Text(line, color = c.muted, modifier = Modifier.testTag("member-card-workouts"))
                        }
                    }
                }
            }
        }
    }
}

/** The workout line as one text: parts joined with " · ", a part that needs renewing bold and in the danger tone. */
@Composable
private fun workoutText(parts: List<PersonDetails.WorkoutPart>) = buildAnnotatedString {
    val danger = LocalOmniColors.current.danger
    val texts = parts.map { p ->
        val key = when {
            p.kind == "personal" && p.state == "renew" -> K.MEMBER_CARD_PERSONAL_RENEW
            p.kind == "personal" -> K.MEMBER_CARD_PERSONAL
            p.state == "renew" -> K.MEMBER_CARD_COUPLES_RENEW
            else -> K.MEMBER_CARD_COUPLES
        }
        p to str(key, "n" to p.n)
    }
    texts.forEachIndexed { i, (p, text) ->
        if (i > 0) append(" · ")
        if (p.state == "renew") withStyle(SpanStyle(fontWeight = FontWeight.Bold, color = danger)) { append(text) } else append(text)
    }
}
