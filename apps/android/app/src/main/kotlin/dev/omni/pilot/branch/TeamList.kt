package dev.omni.pilot.branch

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.omni.pilot.api.model.TeamMember
import dev.omni.pilot.media.LocalRemoteImages
import dev.omni.pilot.media.RemoteImage
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniCard
import dev.omni.pilot.ui.RoleLine
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.text.Collator
import java.util.Locale

/** The role words shown for a trainer or consultant. Any other role is dropped, and no role name is compared to decide behaviour. */
private val ROLE_WORDS = mapOf("trainer" to K.TEAM_ROLE_TRAINER, "consultant" to K.TEAM_ROLE_CONSULTANT)

/** The (wire name, `team.role.*` word) pairs for [roles], in the neutral form (they describe another person, D152); empty when none apply. */
@Composable
internal fun roleWords(roles: List<String>): List<Pair<String, String>> {
    val ctx = LocalStrings.current.copy(form = Form.slash)
    return roles.mapNotNull { r -> ROLE_WORDS[r]?.let { r to Strings.t(it, ctx, emptyMap()) } }
}

/** A round placeholder with the first letters of up to two words of [name]. */
@Composable
internal fun Avatar(name: String, size: Dp, modifier: Modifier = Modifier) {
    val c = LocalOmniColors.current
    val initials = name.trim().split(" ").filter { it.isNotEmpty() }.take(2).joinToString("") { it.take(1) }
    Box(modifier.size(size).clip(CircleShape).background(c.border), contentAlignment = Alignment.Center) {
        Text(initials, color = c.text, fontWeight = FontWeight.SemiBold, fontSize = (size.value / 2.6f).sp)
    }
}

private fun collatorFor(lang: Lang): Collator = Collator.getInstance(if (lang == Lang.he) Locale.forLanguageTag("he") else Locale.ENGLISH)

/**
 * The team: trainers and consultants sorted by name with the collator of [lang], each row a photo (44 dp, round, initials
 * when there is none or it fails), the name and the role words. A picture that fails calls [onExpired]. Rows are tagged
 * `team-row-{staff_id}` (roles `team-roles-{staff_id}`); `team-loading`, `team-error`, `team-retry` and `team-empty` for
 * the other states. It does not scroll itself.
 */
@Composable
fun TeamList(
    state: TeamState,
    lang: Lang,
    images: RemoteImages,
    onOpen: (staffId: String) -> Unit,
    onRetry: () -> Unit,
    onExpired: () -> Unit,
) {
    val c = LocalOmniColors.current
    CompositionLocalProvider(LocalRemoteImages provides images) {
        Column(Modifier.fillMaxWidth().testTag("team-list"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(str(K.TEAM_TITLE), style = MaterialTheme.typography.titleMedium, color = c.text)
            when (state) {
                TeamState.Loading -> Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(Modifier.testTag("team-loading"))
                }

                is TeamState.Failed -> {
                    Banner(resolveError(state.code ?: K.COMMON_UNEXPECTED_ERROR, LocalStrings.current), tone = BannerTone.Danger, modifier = Modifier.testTag("team-error"))
                    OmniButton(str(K.COMMON_RETRY), onClick = onRetry, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("team-retry"))
                }

                is TeamState.Ready -> {
                    val sorted = remember(state.rows, lang) {
                        val collator = collatorFor(lang)
                        state.rows.sortedWith { a, b -> collator.compare(a.display_name, b.display_name) }
                    }
                    if (sorted.isEmpty()) MutedText(str(K.TEAM_EMPTY), Modifier.testTag("team-empty"))
                    for (member in sorted) TeamRow(member, onOpen, onExpired)
                }
            }
        }
    }
}

@Composable
private fun TeamRow(member: TeamMember, onOpen: (String) -> Unit, onExpired: () -> Unit) {
    val c = LocalOmniColors.current
    val roles = roleWords(member.roles.map { it.value })
    OmniCard(onClick = { onOpen(member.staff_id) }, modifier = Modifier.fillMaxWidth().testTag("team-row-${member.staff_id}")) {
        Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            val photo = member.photo?.takeIf { it.content_type.value.startsWith("image/") }
            RemoteImage(
                mediaId = photo?.media_id,
                url = photo?.url,
                smallUrl = photo?.small_url,
                contentDescription = null,
                modifier = Modifier.size(44.dp).clip(CircleShape),
                targetPx = 132,
                fallback = { Avatar(member.display_name, 44.dp) },
                onExpired = onExpired,
            )
            Column(Modifier.weight(1f)) {
                Text(member.display_name, color = c.text, fontWeight = FontWeight.SemiBold)
                if (roles.isNotEmpty()) RoleLine(roles, c.muted, MaterialTheme.typography.bodyMedium, Modifier.testTag("team-roles-${member.staff_id}"), merge = false)
            }
        }
    }
}
