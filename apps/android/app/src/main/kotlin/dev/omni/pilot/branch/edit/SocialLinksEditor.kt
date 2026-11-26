package dev.omni.pilot.branch.edit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.SocialPlatformInput
import dev.omni.pilot.members.FieldTarget
import dev.omni.pilot.members.fieldTarget
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.theme.LocalOmniColors

private fun labelKey(platform: SocialPlatformInput): String = when (platform) {
    SocialPlatformInput.instagram -> K.CARD_PLATFORM_INSTAGRAM
    SocialPlatformInput.facebook -> K.CARD_PLATFORM_FACEBOOK
    SocialPlatformInput.tiktok -> K.CARD_PLATFORM_TIKTOK
    SocialPlatformInput.youtube -> K.CARD_PLATFORM_YOUTUBE
    SocialPlatformInput.linkedin -> K.CARD_PLATFORM_LINKEDIN
    SocialPlatformInput.x -> K.CARD_PLATFORM_X
    SocialPlatformInput.threads -> K.CARD_PLATFORM_THREADS
    SocialPlatformInput.website -> K.CARD_PLATFORM_WEBSITE
}

/**
 * One address field per network, at most eight and one per network, listed as `card.platform.*`. The addresses are left to
 * right in a right-to-left screen. A refused row says `cardEdit.linkInvalid` until it is edited. Tags: `link-{platform}`.
 */
@Composable
fun SocialLinksEditor(links: List<LinkDraft>, enabled: Boolean, onChange: (SocialPlatformInput, String) -> Unit, modifier: Modifier = Modifier, invalidAt: FieldTarget? = null) {
    Column(modifier.fillMaxWidth().testTag("card-edit-links"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(str(K.CARD_EDIT_LINKS), style = MaterialTheme.typography.titleMedium, color = LocalOmniColors.current.text)
        val firstInvalid = links.firstOrNull { it.invalid }
        for (link in links) {
            OmniTextField(
                value = link.url,
                onValueChange = { onChange(link.platform, it) },
                label = str(labelKey(link.platform)),
                modifier = Modifier.let { if (invalidAt != null && link === firstInvalid) it.fieldTarget(invalidAt, focusable = true) else it }.testTag("link-${link.platform.name}"),
                keyboard = KeyboardType.Uri,
                ltr = true,
                enabled = enabled,
                error = if (link.invalid) str(K.CARD_EDIT_LINK_INVALID) else null,
            )
        }
    }
}
