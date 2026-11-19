package dev.omni.pilot.ui

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import dev.omni.pilot.appointments.detail.LocalExternalLinks
import dev.omni.pilot.appointments.detail.openOrNote
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.theme.LocalOmniColors

/** The two legal pages (D453). Both languages open the same pages. */
object LegalLinks {
    const val TERMS = "https://bookandry.com/terms"
    const val PRIVACY = "https://bookandry.com/privacy"
}

/**
 * [sentence] is `legal.agree` already filled with the real [terms] and [privacy] names. Each name's one occurrence, in
 * whichever order they come, carries a link to its own address.
 */
fun legalText(sentence: String, terms: String, privacy: String, linkStyle: TextLinkStyles, onOpen: ((String) -> Unit)? = null): AnnotatedString {
    val at = listOf(terms to LegalLinks.TERMS, privacy to LegalLinks.PRIVACY)
        .map { (name, url) -> Triple(sentence.indexOf(name), name, url) }
        .filter { it.first >= 0 }
        .sortedBy { it.first }
    return buildAnnotatedString {
        var pos = 0
        for ((start, name, url) in at) {
            if (start < pos) continue
            append(sentence.substring(pos, start))
            val link = if (onOpen == null) LinkAnnotation.Url(url, linkStyle) else LinkAnnotation.Url(url, linkStyle) { onOpen(url) }
            withLink(link) { append(name) }
            pos = start + name.length
        }
        append(sentence.substring(pos))
    }
}

/** The one-line agreement under "Send code": small, muted, centred, the two names underlined in the text colour. */
@Composable
fun LegalLine(modifier: Modifier = Modifier) {
    val c = LocalOmniColors.current
    val terms = str(K.LEGAL_TERMS)
    val privacy = str(K.LEGAL_PRIVACY)
    val sentence = str(K.LEGAL_AGREE, "terms" to terms, "privacy" to privacy)
    val style = TextLinkStyles(SpanStyle(color = c.text, textDecoration = TextDecoration.Underline))
    // Compose's own handling of a link is not relied on to survive an address no app can open: the page's links open it.
    val links = LocalExternalLinks.current
    val text = remember(sentence, terms, privacy, c.text, links) { legalText(sentence, terms, privacy, style) { links.openOrNote(it) } }
    Text(
        text,
        modifier = modifier.fillMaxWidth().testTag("legal-line"),
        color = c.muted,
        textAlign = TextAlign.Center,
        style = MaterialTheme.typography.bodySmall,
    )
}
