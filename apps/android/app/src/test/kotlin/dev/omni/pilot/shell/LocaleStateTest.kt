package dev.omni.pilot.shell

import androidx.compose.ui.unit.LayoutDirection
import dev.omni.pilot.api.MeFixtures
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.Lang
import org.junit.Assert.assertEquals
import org.junit.Test

class LocaleStateTest {
    private fun me(language: String): Me =
        OmniJson.json.decodeFromString(Me.serializer(), MeFixtures.withAdmission("admitted").replace("\"language\":\"he\"", "\"language\":\"$language\""))

    @Test fun `signed out follows the device - he and iw give he, else en`() {
        assertEquals(Lang.he, directionLang(null, "he"))
        assertEquals(Lang.he, directionLang(null, "iw"))
        assertEquals(Lang.en, directionLang(null, "en"))
        assertEquals(Lang.en, directionLang(null, "fr"))
    }

    @Test fun `signed in follows the account language even on an English device`() {
        assertEquals(Lang.he, directionLang(me("he"), "en"))
        assertEquals(Lang.en, directionLang(me("en"), "he"))
    }

    @Test fun `Hebrew gives Rtl and English Ltr`() {
        assertEquals(LayoutDirection.Rtl, localeFor(null, "he").direction)
        assertEquals(LayoutDirection.Ltr, localeFor(me("en"), "he").direction)
        val s = localeFor(me("he"), "en")
        assertEquals(LocaleState(Lang.he, Form.feminine, LayoutDirection.Rtl), s)
    }
}
