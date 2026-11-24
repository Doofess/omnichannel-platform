package dev.omni.pilot.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.HomeAddress
import dev.omni.pilot.api.model.Locality
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import dev.omni.pilot.testing.editableText
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class HomeAddressFieldsTest {
    @get:Rule val rule = createComposeRule()

    private val list = listOf(
        Locality(3000, "ירושלים", "Jerusalem"),
        Locality(5000, "תל אביב - יפו", "Tel Aviv - Yafo"),
        Locality(1234, "גנות", null),
    )

    private var latest = AddressDraft.Empty

    private fun show(start: AddressDraft = AddressDraft.Empty, localities: List<Locality>? = list, lang: Lang = Lang.he, enabled: Boolean = true) {
        latest = start
        rule.setOmni(lang) {
            var d by remember { mutableStateOf(start) }
            HomeAddressFields(d, localities, { d = it; latest = it }, errors = emptyMap(), enabled = enabled, tag = "addr")
        }
    }

    private fun star(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true)

    @Test fun `the country shows Israel, is disabled and has no star`() {
        show(AddressDraft(3000, "ירושלים", "הרצל", "12"))
        assertEquals(hebrew(K.DETAILS_COUNTRY_ISRAEL), rule.onNodeWithTag("addr-country").editableText())
        rule.onNodeWithTag("addr-country").assertIsNotEnabled()
        star("addr-country").assertNotStarred()
    }

    @Test fun `the city is starred only while the street or the house number holds text, the street only while the house number does`() {
        show()
        star("addr-city").assertNotStarred()
        star("addr-street").assertNotStarred()
        rule.onNodeWithTag("addr-street").performTextInput("הרצל")
        rule.waitForIdle()
        star("addr-city").assertStarred()
        star("addr-street").assertNotStarred()
        rule.onNodeWithTag("addr-house").performTextInput("12")
        rule.waitForIdle()
        star("addr-city").assertStarred()
        star("addr-street").assertStarred()
        star("addr-house").assertNotStarred()
        rule.onNodeWithTag("addr-street").performTextReplacement("")
        rule.waitForIdle()
        rule.onNodeWithTag("addr-house").performTextReplacement("")
        rule.waitForIdle()
        star("addr-city").assertNotStarred()
    }

    @Test fun `typing 12 alef-bet into the house number gives 12 with the letters only`() {
        show()
        rule.onNodeWithTag("addr-house").performTextInput("12 א-ב")
        rule.waitForIdle()
        assertEquals("12אב", latest.houseNumber)
        assertEquals("12אב", rule.onNodeWithTag("addr-house").editableText())
    }

    @Test fun `the house number keeps ten characters`() {
        show()
        rule.onNodeWithTag("addr-house").performTextInput("1234567890123")
        rule.waitForIdle()
        assertEquals("1234567890", latest.houseNumber)
    }

    @Test fun `typing part of a city lists it, and picking it sets the code and writes the name`() {
        show()
        rule.onNodeWithTag("addr-city").performTextInput("ירו")
        rule.waitForIdle()
        rule.onNodeWithTag("addr-city-option-3000").assertExists()
        assertEquals(0, rule.onAllNodesWithTag("addr-city-option-5000").fetchSemanticsNodes().size)
        rule.onNodeWithTag("addr-city-option-3000").performClick()
        rule.waitForIdle()
        assertEquals(3000, latest.cityCode)
        assertEquals("ירושלים", latest.cityText)
        assertEquals("ירושלים", rule.onNodeWithTag("addr-city").editableText())
        // A picked city lists nothing more.
        assertEquals(0, rule.onAllNodesWithTag("addr-city-option-3000").fetchSemanticsNodes().size)
    }

    @Test fun `typing after a pick clears the code and emptying the text clears the city`() {
        show(AddressDraft(3000, "ירושלים", "", ""))
        rule.onNodeWithTag("addr-city").performTextReplacement("ירושלי")
        rule.waitForIdle()
        assertEquals(null, latest.cityCode)
        assertEquals("ירושלי", latest.cityText)
        rule.onNodeWithTag("addr-city").performTextReplacement("")
        rule.waitForIdle()
        assertEquals(AddressDraft.Empty, latest)
        assertEquals(0, rule.onAllNodesWithTag("addr-city-none").fetchSemanticsNodes().size)
    }

    @Test fun `text that matches nothing shows the no-match line`() {
        show()
        rule.onNodeWithTag("addr-city").performTextInput("zzz")
        rule.waitForIdle()
        rule.onNodeWithText(hebrew(K.DETAILS_CITY_NONE)).assertExists()
        rule.onNodeWithTag("addr-city-none").assertExists()
    }

    @Test fun `no list shows no matches and no no-match line, and the field stays usable`() {
        show(localities = null)
        rule.onNodeWithTag("addr-city").performTextInput("ירו")
        rule.waitForIdle()
        assertEquals(0, rule.onAllNodesWithTag("addr-city-none").fetchSemanticsNodes().size)
        assertEquals("ירו", latest.cityText)
        rule.onNodeWithTag("addr-city").performTextReplacement("")
        rule.waitForIdle()
        assertEquals(AddressDraft.Empty, latest)
    }

    @Test fun `in English the English name shows, or the Hebrew name when there is none`() {
        show(lang = Lang.en)
        rule.onNodeWithTag("addr-city").performTextInput("jer")
        rule.waitForIdle()
        rule.onNodeWithTag("addr-city-option-3000").assertExists()
        assertEquals("Jerusalem", textOf("addr-city-option-3000"))
        rule.onNodeWithTag("addr-city").performTextReplacement("גנות")
        rule.waitForIdle()
        assertEquals("גנות", textOf("addr-city-option-1234"))
    }

    @Test fun `a pick in English writes the English name`() {
        show(lang = Lang.en)
        rule.onNodeWithTag("addr-city").performTextInput("tel")
        rule.waitForIdle()
        rule.onNodeWithTag("addr-city-option-5000").performClick()
        rule.waitForIdle()
        assertEquals("Tel Aviv - Yafo", latest.cityText)
        assertEquals(5000, latest.cityCode)
    }

    @Test fun `at most eight matches are listed, each a button at least 48 dp tall`() {
        val many = (1..20).map { Locality(it, "עיר $it", null) }
        show(localities = many)
        rule.onNodeWithTag("addr-city").performTextInput("עיר")
        rule.waitForIdle()
        val rows = (1..20).filter { rule.onAllNodesWithTag("addr-city-option-$it").fetchSemanticsNodes().isNotEmpty() }
        assertEquals(8, rows.size)
        val node = rule.onNodeWithTag("addr-city-option-${rows.first()}").fetchSemanticsNode()
        assertEquals(Role.Button, node.config.getOrNull(SemanticsProperties.Role))
        val density = Density(RuntimeEnvironment.getApplication().resources.displayMetrics.density)
        assertTrue("row height ${node.size.height}", node.size.height >= with(density) { 48.dp.toPx() } - 1)
    }

    @Test fun `the placeholder of the city field is the search text`() {
        show()
        rule.onNodeWithTag("addr-city").performClick()
        rule.waitForIdle()
        rule.onNodeWithText(hebrew(K.DETAILS_CITY_SEARCH)).assertExists()
    }

    @Test fun `a stored address starts the draft with the city name in the language`() {
        val a = HomeAddress("IL", 3000, "ירושלים", "Jerusalem", "הרצל", "12א")
        assertEquals(AddressDraft(3000, "ירושלים", "הרצל", "12א"), a.toDraft(Lang.he))
        assertEquals(AddressDraft(3000, "Jerusalem", "הרצל", "12א"), a.toDraft(Lang.en))
        assertEquals(AddressDraft(3000, "ירושלים", "", ""), a.copy(city_en = null, street = null, house_number = null).toDraft(Lang.en))
        assertEquals(AddressDraft.Empty, (null as HomeAddress?).toDraft(Lang.he))
    }

    @Test fun `the body is null for an empty address and carries only what is filled`() {
        assertEquals(null, AddressDraft.Empty.body())
        assertEquals(null, AddressDraft(null, "", "  ", " ").body())
        assertEquals("""{"city_code":3000}""", kotlinx.serialization.json.Json { explicitNulls = false }.encodeToString(dev.omni.pilot.api.model.HomeAddressInput.serializer(), AddressDraft(3000, "x", "", "").body()!!))
    }

    private fun textOf(tag: String): String =
        rule.onNodeWithTag(tag).fetchSemanticsNode().let { n -> collect(n).joinToString("") }

    private fun collect(n: androidx.compose.ui.semantics.SemanticsNode): List<String> =
        n.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } + n.children.flatMap { collect(it) }
}
