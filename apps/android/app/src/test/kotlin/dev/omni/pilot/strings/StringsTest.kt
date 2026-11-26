package dev.omni.pilot.strings

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class StringsTest {
    private val he = StringContext(Lang.he, Form.slash)

    @Before fun strict() { Strings.strictArgs = true }
    @After fun restore() { Strings.strictArgs = true }

    @Test fun `picks the English text`() {
        assertEquals("Sign In", Strings.t(K.SIGN_IN_TITLE, StringContext(Lang.en, Form.slash)))
    }

    @Test fun `picks the Hebrew form`() {
        fun h(form: Form) = Strings.t(K.DESK_PENDING_BODY, StringContext(Lang.he, form))
        assertEquals("הצג את המסך הזה בקבלה. הצוות יבדוק תעודה מזהה ואת מזהה הבקשה.", h(Form.masculine))
        assertEquals("הציגי את המסך הזה בקבלה. הצוות יבדוק תעודה מזהה ואת מזהה הבקשה.", h(Form.feminine))
        assertEquals("הצג/י את המסך הזה בקבלה. הצוות יבדוק תעודה מזהה ואת מזהה הבקשה.", h(Form.slash))
    }

    @Test fun `formFor maps the account value`() {
        assertEquals(Form.slash, formFor(null))
        assertEquals(Form.slash, formFor("prefer_not_to_say"))
        assertEquals(Form.feminine, formFor("feminine"))
        assertEquals(Form.masculine, formFor("masculine"))
    }

    @Test fun `isolates phone email and code`() {
        val text = Strings.t(K.PHONE_CODE_SENT_TO, he, mapOf("phone" to "+972500009999"))
        assertTrue(text, text.contains("⁦+972500009999⁩"))
        assertEquals("שלחנו קוד בוואטסאפ אל ⁦+972500009999⁩", text)
    }

    @Test fun `does not isolate other args`() {
        val text = Strings.t(K.COMMON_TRY_AGAIN_IN, he, mapOf("seconds" to 30))
        assertEquals("נסה/י שוב בעוד 30 שנ׳", text)
    }

    @Test fun `a missing arg throws when strict`() {
        assertThrows(IllegalStateException::class.java) { Strings.t(K.PHONE_CODE_SENT_TO, he) }
    }

    @Test fun `a missing arg renders the placeholder when not strict`() {
        Strings.strictArgs = false
        assertTrue(Strings.t(K.PHONE_CODE_SENT_TO, he).contains("{phone}"))
    }

    @Test fun `errorMessage returns null for an unknown code`() {
        assertNull(Strings.errorMessage("NO_SUCH_CODE", he))
    }

    @Test fun `errorMessage picks the Hebrew form`() {
        assertEquals("הקוד שגוי, או שהמספר לא רשום אצלנו. נסי שוב או פני לקבלה.", Strings.errorMessage("CHALLENGE_INVALID", StringContext(Lang.he, Form.feminine)))
    }

    @Test fun `tAbout uses the subject form`() {
        val text = Strings.tAbout(Form.feminine, K.DESK_PENDING_BODY, StringContext(Lang.he, Form.masculine))
        assertEquals("הציגי את המסך הזה בקבלה. הצוות יבדוק תעודה מזהה ואת מזהה הבקשה.", text)
    }

    @Test fun `hyphenates a Hebrew prefix before a non-Hebrew value`() {
        fun h(tpl: String, name: String, v: String) = Strings.fillTemplate(tpl, true, mapOf(name to v))
        assertEquals("ל-Synthetic Trainer Desk", h("ל{name}", "name", "Synthetic Trainer Desk"))
        assertEquals("לנועה", h("ל{name}", "name", "נועה"))
        assertEquals("גם ל-Synthetic", h("גם ל{name}", "name", "Synthetic"))
        assertEquals("ב-18:00", h("ב{time}", "time", "18:00"))
        assertEquals("ל-Synthetic", h("ל-{name}", "name", "Synthetic"))
        assertEquals("של Synthetic", h("של {name}", "name", "Synthetic"))
        assertEquals("ל-\u2066+972501234567\u2069", h("ל{phone}", "phone", "+972501234567"))
        assertEquals("to Synthetic", Strings.fillTemplate("to {name}", false, mapOf("name" to "Synthetic")))
    }

    @Test fun `negative prefix cases and two params`() {
        fun f(tpl: String, vararg a: Pair<String, String>) = Strings.fillTemplate(tpl, true, mapOf(*a))
        assertEquals("שלSynthetic", f("של{name}", "name" to "Synthetic"))
        assertEquals("כמוSynthetic", f("כמו{x}", "x" to "Synthetic"))
        assertEquals("ל-Synthetic Desk", f("ל{name} {x}", "name" to "Synthetic", "x" to "Desk"))
    }

    @Test fun `t applies the prefix hyphen for Hebrew only`() {
        val args = mapOf<String, Any>("name" to "Synthetic Trainer")
        assertEquals("התור הועבר ל-Synthetic Trainer", Strings.t(K.FEEDBACK_HANDED_OFF, he, args))
        assertEquals("התור הועבר ל-Synthetic Trainer", Strings.tAbout(Form.slash, K.FEEDBACK_HANDED_OFF, he, args))
        assertTrue(!Strings.t(K.FEEDBACK_HANDED_OFF, StringContext(Lang.en, Form.slash), args).contains("-"))
    }
}
