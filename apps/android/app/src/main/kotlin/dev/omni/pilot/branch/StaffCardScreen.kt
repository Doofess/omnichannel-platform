package dev.omni.pilot.branch

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.Certificate
import dev.omni.pilot.api.model.StaffCard
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.appointments.detail.dialOrNote
import dev.omni.pilot.appointments.detail.openOrNote
import dev.omni.pilot.media.ImageViewer
import dev.omni.pilot.media.LocalRemoteImages
import dev.omni.pilot.media.PdfFile
import dev.omni.pilot.media.PdfPages
import dev.omni.pilot.media.PdfViewer
import dev.omni.pilot.media.RemoteImage
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.media.ViewerImage
import dev.omni.pilot.media.openPdfPages
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.EditButton
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.WhatsAppButton
import dev.omni.pilot.ui.OmniCard
import dev.omni.pilot.ui.RoleLine
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.formatPhone
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.io.File
import kotlinx.coroutines.launch

private const val CERTIFICATE_COLUMNS = 2

/** A certificate viewer open over the card. It keeps only ids and an index (plan 37 ruling 7); the media come from the model's state. */
private sealed interface Open {
    /** The image viewer at [index] among the card's image certificates. */
    data class Pictures(val index: Int) : Open

    /** The PDF viewer for [id]; [captured] is what to show if a re-read card no longer lists it. */
    data class Pdf(val id: String, val captured: Certificate) : Open
}

private fun Certificate.isImage() = file.content_type.value.startsWith("image/")
private fun Certificate.isPdf() = file.content_type.value == "application/pdf"

/** A small "Hidden" mark: the word, so the state never relies on colour alone. Tag `card-hidden`. */
@Composable
private fun HiddenBadge(modifier: Modifier = Modifier) {
    val c = LocalOmniColors.current
    Surface(
        modifier = modifier.testTag("card-hidden"),
        shape = RoundedCornerShape(50),
        color = c.surface,
        border = BorderStroke(1.dp, c.border),
    ) {
        Text(str(K.CARD_HIDDEN), Modifier.padding(horizontal = 10.dp, vertical = 2.dp), color = c.text, style = MaterialTheme.typography.labelMedium)
    }
}

/**
 * One staff member's card (plan 37 Task 6), read-only. It reads through [model] when it opens and shows the hero picture,
 * photo, name and role words, bio, the phone row (when the card has one), social links and the certificate tiles; a tile opens
 * the image viewer or, for a PDF, the PDF viewer over the card. The `card.hidden` badge shows wherever the server sent a
 * `true` flag and nowhere else; no role is checked (ruling 8). A picture or file that fails asks the model to re-read
 * ([CardModel.onMediaExpired]); an open viewer follows the new links. [clipboard] copies text (the website address). [openPages] opens a
 * downloaded PDF (a test replaces it).
 * [onEdit] and [onManage] show the `card.edit` and `card.manage` buttons under the title once the card is read; the route decides
 * who gets them (plan 37b ruling 18), this screen checks no role.
 * Tags: `staff-card`, `card-edit`, `card-manage`, `card-name`, `card-hero`, `card-photo`, `card-phone`, `card-call`, `card-whatsapp`,
 * `certificate-{id}`, `card-hidden`, `card-loading`, `card-error`, `card-retry`, `card-not-found`.
 */
@Composable
fun StaffCardScreen(
    model: CardModel,
    lang: Lang,
    images: RemoteImages,
    pdf: PdfFile,
    links: ExternalLinks,
    clipboard: (String) -> Unit,
    openPages: (File) -> PdfPages? = ::openPdfPages,
    onEdit: (() -> Unit)? = null,
    onManage: (() -> Unit)? = null,
) {
    val state by model.state.collectAsState()
    val scope = rememberCoroutineScope()
    var open by remember { mutableStateOf<Open?>(null) }
    LaunchedEffect(model) { model.load() }
    val expired: () -> Unit = { scope.launch { model.onMediaExpired() } }
    CompositionLocalProvider(LocalRemoteImages provides images) {
        Box(Modifier.fillMaxSize().testTag("staff-card")) {
            val viewerOpen = open != null && state is CardState.Ready
            // While a viewer is open the page behind it is out of the accessibility tree, so TalkBack lands on the viewer.
            Screen(title = str(K.BRANCH_TITLE), icon = AppIcons.IdentificationCard, modifier = if (viewerOpen) Modifier.clearAndSetSemantics {} else Modifier) {
                when (val s = state) {
                    CardState.Loading -> Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(Modifier.testTag("card-loading"))
                    }

                    CardState.NotFound -> Banner(str(K.CARD_NOT_FOUND), modifier = Modifier.testTag("card-not-found"))

                    is CardState.Failed -> {
                        Banner(resolveError(s.code ?: K.COMMON_UNEXPECTED_ERROR, LocalStrings.current), tone = BannerTone.Danger, modifier = Modifier.testTag("card-error"))
                        OmniButton(str(K.COMMON_RETRY), onClick = { scope.launch { model.load() } }, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("card-retry"))
                    }

                    is CardState.Ready -> {
                        if (onManage != null) OmniButton(str(K.CARD_MANAGE), onClick = onManage, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("card-manage"))
                        CardBody(s.card, links, clipboard, expired, onEdit) { open = it }
                    }
                }
            }
            val ready = state as? CardState.Ready
            if (ready != null) {
                when (val o = open) {
                    null -> Unit
                    is Open.Pictures -> {
                        val pictures = ready.card.certificates.filter { it.isImage() }
                        ImageViewer(
                            images = pictures.map { ViewerImage(it.file.media_id, it.file.url, it.title) },
                            start = o.index,
                            imagesLoader = images,
                            onClose = { open = null },
                            onExpired = expired,
                        )
                    }

                    is Open.Pdf -> {
                        val current = ready.card.certificates.firstOrNull { it.id == o.id } ?: o.captured
                        PdfViewer(
                            url = current.file.url,
                            title = current.title,
                            fetch = { pdf.fetch(it) },
                            open = openPages,
                            onClose = { open = null },
                            onExpired = expired,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun CardBody(
    card: StaffCard,
    links: ExternalLinks,
    clipboard: (String) -> Unit,
    onExpired: () -> Unit,
    onEdit: (() -> Unit)?,
    onOpen: (Open) -> Unit,
) {
    val c = LocalOmniColors.current
    val roles = roleWords(card.roles.map { it.value })
    val hero = card.background?.takeIf { it.content_type.value.startsWith("image/") }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        if (hero != null) {
            RemoteImage(
                mediaId = hero.media_id,
                url = hero.url,
                contentDescription = null,
                modifier = Modifier.fillMaxWidth().height(160.dp).clip(RoundedCornerShape(12.dp)).testTag("card-hero"),
                targetPx = 800,
                fallback = { Box(Modifier.fillMaxWidth().height(160.dp).clip(RoundedCornerShape(12.dp)).background(c.border)) },
                onExpired = onExpired,
            )
        }
        if (card.background_hidden == true) HiddenBadge()
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            val photo = card.photo?.takeIf { it.content_type.value.startsWith("image/") }
            RemoteImage(
                mediaId = photo?.media_id,
                url = photo?.url,
                smallUrl = photo?.small_url,
                contentDescription = card.display_name,
                modifier = Modifier.size(96.dp).clip(CircleShape).testTag("card-photo"),
                targetPx = 288,
                fallback = { Avatar(card.display_name, 96.dp) },
                onExpired = onExpired,
            )
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(card.display_name, style = MaterialTheme.typography.headlineSmall, color = c.text, modifier = Modifier.weight(1f).testTag("card-name"))
                    if (onEdit != null) EditButton(str(K.CARD_EDIT), onClick = onEdit, modifier = Modifier.testTag("card-edit"))
                }
                if (roles.isNotEmpty()) RoleLine(roles, c.muted, LocalTextStyle.current, Modifier.testTag("card-roles"))
                if (card.hidden == true) HiddenBadge()
                if (card.photo_hidden == true) HiddenBadge()
            }
        }
        card.bio?.takeIf { it.isNotBlank() }?.let { Text(it, color = c.text, modifier = Modifier.testTag("card-bio")) }
        card.phone?.let { phone ->
            Column(Modifier.fillMaxWidth().testTag("card-phone"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(isolate(formatPhone(phone.e164)), color = c.text)
                OmniButton(str(K.CARD_CALL), onClick = { links.dialOrNote("tel:" + phone.e164) }, modifier = Modifier.testTag("card-call"))
                if (isHttps(phone.whatsapp_url)) {
                    WhatsAppButton(str(K.CARD_WHATSAPP), onClick = { links.openOrNote(phone.whatsapp_url) }, modifier = Modifier.testTag("card-whatsapp"))
                }
            }
        }
        if (card.social_links.isNotEmpty()) SocialLinks(card.social_links, links, clipboard)
        if (card.certificates.isNotEmpty()) Certificates(card.certificates, onExpired, onOpen)
    }
}

@Composable
private fun Certificates(items: List<Certificate>, onExpired: () -> Unit, onOpen: (Open) -> Unit) {
    val c = LocalOmniColors.current
    val pictures = items.filter { it.isImage() }
    Column(Modifier.fillMaxWidth().testTag("card-certificates"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(str(K.CARD_CERTIFICATES), style = MaterialTheme.typography.titleMedium, color = c.text)
        items.chunked(CERTIFICATE_COLUMNS).forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (cert in row) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        OmniCard(
                            onClick = {
                                when {
                                    cert.isPdf() -> onOpen(Open.Pdf(cert.id, cert))
                                    cert.isImage() -> onOpen(Open.Pictures(pictures.indexOfFirst { it.id == cert.id }.coerceAtLeast(0)))
                                }
                            },
                            modifier = Modifier.fillMaxWidth().testTag("certificate-${cert.id}"),
                        ) {
                            Column(Modifier.padding(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                RemoteImage(
                                    mediaId = cert.preview.media_id,
                                    url = cert.preview.url,
                                    contentDescription = null,
                                    modifier = Modifier.fillMaxWidth().height(96.dp).clip(RoundedCornerShape(8.dp)),
                                    targetPx = 360,
                                    fallback = { Box(Modifier.fillMaxWidth().height(96.dp).clip(RoundedCornerShape(8.dp)).background(c.border)) },
                                    onExpired = onExpired,
                                )
                                Text(cert.title, color = c.text, fontWeight = FontWeight.SemiBold)
                            }
                        }
                        if (cert.hidden == true) HiddenBadge()
                    }
                }
                repeat(CERTIFICATE_COLUMNS - row.size) { Box(Modifier.weight(1f)) }
            }
        }
    }
}
