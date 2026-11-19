package dev.omni.pilot.branch

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.StaffCardSocialLink
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.appointments.detail.openOrNote
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniCard
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.delay

private val PLATFORM_LABELS = mapOf(
    "instagram" to K.CARD_PLATFORM_INSTAGRAM,
    "facebook" to K.CARD_PLATFORM_FACEBOOK,
    "tiktok" to K.CARD_PLATFORM_TIKTOK,
    "youtube" to K.CARD_PLATFORM_YOUTUBE,
    "linkedin" to K.CARD_PLATFORM_LINKEDIN,
    "x" to K.CARD_PLATFORM_X,
    "threads" to K.CARD_PLATFORM_THREADS,
    "website" to K.CARD_PLATFORM_WEBSITE,
)

private const val COPIED_MS = 2_000L

/**
 * A card's social links as text buttons with the platform name, in the server's order (plan 37 ruling 3). Only an `https://`
 * link opens. The website is any address, so it is never opened: its address is shown (left to right) with a Copy button
 * that calls [clipboard] and says `common.copied` for two seconds. An unknown platform shows its raw name.
 * Tags: `social-{platform}`, `card-copy-website`.
 */
@Composable
fun SocialLinks(links: List<StaffCardSocialLink>, external: ExternalLinks, clipboard: (String) -> Unit, modifier: Modifier = Modifier) {
    val c = LocalOmniColors.current
    Column(modifier.fillMaxWidth().testTag("card-links"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(str(K.CARD_LINKS), style = MaterialTheme.typography.titleMedium, color = c.text)
        for (link in links) {
            val platform = link.platform.value
            val name = PLATFORM_LABELS[platform]?.let { str(it) } ?: platform
            if (platform == "website") {
                WebsiteRow(name, link.url, clipboard, Modifier.testTag("social-website"))
            } else if (isHttps(link.url)) {
                OmniButton(name, onClick = { external.openOrNote(link.url) }, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("social-$platform"))
            }
        }
    }
}

@Composable
private fun WebsiteRow(name: String, url: String, clipboard: (String) -> Unit, modifier: Modifier) {
    var copied by remember(url) { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            delay(COPIED_MS)
            copied = false
        }
    }
    OmniCard(onClick = null, modifier = modifier.fillMaxWidth()) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(name, color = LocalOmniColors.current.text)
            MutedText(isolate(url))
            OmniButton(
                if (copied) str(K.COMMON_COPIED) else str(K.COMMON_COPY),
                onClick = {
                    clipboard(url)
                    copied = true
                },
                variant = ButtonVariant.Secondary,
                modifier = Modifier.testTag("card-copy-website"),
            )
        }
    }
}
