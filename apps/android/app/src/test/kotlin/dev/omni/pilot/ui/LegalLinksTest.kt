package dev.omni.pilot.ui

import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.TextLinkStyles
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
