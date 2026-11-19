package dev.omni.pilot.ui

import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.TextLinkStyles
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.appointments.detail.openOrNote
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.english
import dev.omni.pilot.testing.hebrew
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LegalLinksTest {
    private val style = TextLinkStyles(null)

    private fun check(sentence: String, terms: String, privacy: String) {
        val out = legalText(sentence, terms, privacy, style)
        assertEquals(sentence, out.text)
        assertTrue(out.text.endsWith("."))
        val links = out.getLinkAnnotations(0, out.length)
        assertEquals(2, links.size)
        val byUrl = links.associateBy { (it.item as LinkAnnotation.Url).url }
        val t = byUrl.getValue(LegalLinks.TERMS)
        val p = byUrl.getValue(LegalLinks.PRIVACY)
        assertEquals(terms, out.text.substring(t.start, t.end))
        assertEquals(privacy, out.text.substring(p.start, p.end))
    }

    // The Windows app's copy is `legalLinks` in packages/client-core (pinned by its theme.test.ts): both follow D453.
    @Test fun `each link goes through the given opener, so a failure is handled there and not by Compose`() {
        val opened = mutableListOf<String>()
        val out = legalText("Terms and Privacy.", "Terms", "Privacy", style) { opened += it }
        for (a in out.getLinkAnnotations(0, out.length)) {
            val link = a.item as LinkAnnotation.Url
            link.linkInteractionListener!!.onClick(link)
        }
        assertEquals(setOf(LegalLinks.TERMS, LegalLinks.PRIVACY), opened.toSet())
        assertEquals(2, opened.size)
    }

    @Test fun `the opener of the legal line shows the note when nothing can open the address`() {
        Feedback.clear()
        val links = ExternalLinks { false }
        val out = legalText("Terms and Privacy.", "Terms", "Privacy", style) { links.openOrNote(it) }
        val link = out.getLinkAnnotations(0, 5).single().item as LinkAnnotation.Url
        link.linkInteractionListener!!.onClick(link)
        assertEquals(K.COMMON_LINK_UNAVAILABLE, Feedback.message.value)
        Feedback.clear()
    }

    @Test fun `the two addresses are the ones of D453`() {
        assertEquals("https://bookandry.com/terms", LegalLinks.TERMS)
        assertEquals("https://bookandry.com/privacy", LegalLinks.PRIVACY)
    }

    @Test fun `Hebrew sentence links exactly the two names`() {
        val terms = hebrew(K.LEGAL_TERMS)
        val privacy = hebrew(K.LEGAL_PRIVACY)
        check(hebrew(K.LEGAL_AGREE, "terms" to terms, "privacy" to privacy), terms, privacy)
    }

    @Test fun `English sentence links exactly the two names`() {
        val terms = english(K.LEGAL_TERMS)
        val privacy = english(K.LEGAL_PRIVACY)
        check(english(K.LEGAL_AGREE, "terms" to terms, "privacy" to privacy), terms, privacy)
    }

    @Test fun `the privacy name before the terms name still links each to its own address`() {
        check("A Privacy and Terms.", "Terms", "Privacy")
    }
}
