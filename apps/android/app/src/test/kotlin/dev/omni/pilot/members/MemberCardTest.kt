package dev.omni.pilot.members

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.appointments.staff.MemberSearch
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.formatPhone
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The member list card (D471, Task 14): photo, name, badge, gender icon, phone, age and the workout line. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class MemberCardTest {
    @get:Rule val rule = createComposeRule()

    private fun credit(available: Int, expired: Int = 0, bought: Boolean = true) =
        """{"available":$available,"expired_unused":$expired,"override_consumptions":0,"bought":$bought}"""

    private fun member(
        id: String = "m1",
        name: String = "Dana",
        active: Boolean = true,
        form: String? = null,
        gender: String? = null,
        age: Int? = null,
        credit: String? = null,
        couples: String? = null,
    ): Member = OmniJson.json.decodeFromString(
        Member.serializer(),
        """{"id":"$id","branch_id":"b1","display_name":"$name","form_of_address":${form?.let { "\"$it\"" }},"phone_e164":"+972501234567","active":$active,
        |"membership_expires_on":null,"membership_current":true,"bookable":$active,"admission_state":"admitted","assigned_trainer":null,
        |"credit":$credit,"couples_credit":$couples,"counselling_credit":null,"assigned_consultant":null,"couple_id":null,"partner":null,"version":1
        |${gender?.let { ""","gender":"$it"""" } ?: ""}${age?.let { ""","age":$it""" } ?: ""}}""".trimMargin().replace("\n", ""),
    )

    private fun show(m: Member, photo: PhotoRef? = null, form: Form = Form.slash, onClick: () -> Unit = {}) {
        rule.setOmni(form = form) { MemberCard(m, photo, onClick) }
    }

    /** The texts of the bold, danger-coloured spans of the workout line. */
    private fun renewParts(): List<String> {
        val c = dev.omni.pilot.ui.theme.Tokens.light.danger
        val t = node("member-card-workouts").fetchSemanticsNode().config[SemanticsProperties.Text].single()
        return t.spanStyles.filter { it.item.fontWeight == androidx.compose.ui.text.font.FontWeight.Bold && it.item.color == c }.map { t.text.substring(it.start, it.end) }
    }

    // The card is one merged button for accessibility; its parts are read in the unmerged tree.
    private fun node(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true)

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    @Test fun `never-bought hides the type`() {
        show(member(credit = credit(0, bought = false), couples = credit(0, bought = false)))
        assertFalse(exists("member-card-workouts"))
    }

    @Test fun `a bought personal package shows its count`() {
        show(member(credit = credit(5)))
        node("member-card-workouts").assertTextEquals(hebrew(K.MEMBER_CARD_PERSONAL, "n" to 5))
    }

    @Test fun `used-up personal shows אישיים צריך לחדש marked`() {
        show(member(credit = credit(0)))
        node("member-card-workouts").assertTextEquals(hebrew(K.MEMBER_CARD_PERSONAL_RENEW))
        assertEquals("the renew part is bold and in the danger tone, not colour alone", listOf(hebrew(K.MEMBER_CARD_PERSONAL_RENEW)), renewParts())
    }

    @Test fun `expired with workouts left also renews`() {
        show(member(credit = credit(0, expired = 3)))
        node("member-card-workouts").assertTextEquals(hebrew(K.MEMBER_CARD_PERSONAL_RENEW))
        assertEquals(listOf(hebrew(K.MEMBER_CARD_PERSONAL_RENEW)), renewParts())
    }

    @Test fun `personal and couples parts are joined with a middle dot`() {
        show(member(credit = credit(5), couples = credit(0)))
        node("member-card-workouts").assertTextEquals(hebrew(K.MEMBER_CARD_PERSONAL, "n" to 5) + " · " + hebrew(K.MEMBER_CARD_COUPLES_RENEW))
        assertEquals("only the couples part renews", listOf(hebrew(K.MEMBER_CARD_COUPLES_RENEW)), renewParts())
    }

    @Test fun `no credit for a receptionist shows no line`() {
        show(member(credit = null, couples = null, age = 30))
        assertFalse(exists("member-card-workouts"))
        assertTrue(exists("member-card-age"))
    }

    @Test fun `male and female show their icon with its description`() {
        show(member(gender = "female"))
        assertTrue(exists("member-card-gender-female"))
        assertFalse(exists("member-card-gender-male"))
        node("member-card-gender-female").assertContentDescription(hebrew(K.GENDER_FEMALE))
    }

    @Test fun `other gender shows no icon`() {
        show(member(gender = "other"))
        assertFalse(exists("member-card-gender-male") || exists("member-card-gender-female"))
    }

    @Test fun `prefer_not_to_say shows no icon`() {
        show(member(gender = "prefer_not_to_say"))
        assertFalse(exists("member-card-gender-male") || exists("member-card-gender-female"))
    }

    @Test fun `age shows גיל 26`() {
        show(member(age = 26))
        node("member-card-age").assertTextEquals(hebrew(K.MEMBER_CARD_AGE, "n" to 26))
    }

    @Test fun `no age shows no age`() {
        show(member())
        assertFalse(exists("member-card-age"))
    }

    @Test fun `the phone shows on the card, formatted`() {
        show(member())
        assertTrue(node("member-card-phone").fetchSemanticsNode().config[SemanticsProperties.Text].joinToString("") { it.text }.contains(formatPhone("+972501234567")))
    }

    private fun SemanticsNodeInteraction.layout(): TextLayoutResult {
        val results = mutableListOf<TextLayoutResult>()
        fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!.invoke(results)
        return results.first()
    }

    @Test @Config(fontScale = 1.3f) fun `a long name with the badge and the gender icon in a 360dp card at font scale 1_3 is not cut, and the phone sits below it`() {
        rule.setOmni { Box(Modifier.width(360.dp)) { MemberCard(member(name = "David Cohen-Levi", gender = "male"), null, {}) } }
        val name = node("member-card-name")
        assertFalse("the name is cut", name.layout().hasVisualOverflow)
        assertTrue(exists("member-card-badge") && exists("member-card-gender-male"))
        val nameBox = name.fetchSemanticsNode().boundsInRoot
        val phoneBox = node("member-card-phone").fetchSemanticsNode().boundsInRoot
        assertTrue("the phone (${phoneBox.top}) is below the name (${nameBox.bottom})", phoneBox.top >= nameBox.bottom - 1f)
        // The badge and the icon stay on the name's line.
        val badgeBox = node("member-card-badge").fetchSemanticsNode().boundsInRoot
        assertTrue("the badge shares the name's line", badgeBox.top < nameBox.bottom)
    }

    @Test fun `an inactive feminine member reads the feminine form for a masculine viewer`() {
        show(member(active = false, form = "feminine"), form = Form.masculine)
        node("member-card-badge").assertTextEquals("לא פעילה")
    }

    @Test fun `an active masculine member reads the masculine form for a feminine viewer`() {
        show(member(active = true, form = "masculine"), form = Form.feminine)
        node("member-card-badge").assertTextEquals("פעיל")
    }

    @Test fun `a member without a photo shows the user icon`() {
        show(member())
        assertTrue(exists("member-card-photo"))
        assertTrue(exists("member-card-photo-icon"))
    }

    @Test fun `a click on the card reports it`() {
        var clicked = 0
        show(member(), onClick = { clicked++ })
        node("member-card-m1").performClick()
        assertEquals(1, clicked)
    }

    @Test fun `the booking member search still renders the old row`() {
        val m = member(credit = credit(5))
        rule.setOmni { MemberSearch(text = "", results = listOf(m), searched = true, error = null, onSearch = {}, onPick = {}) }
        assertTrue(exists("member-m1"))
        assertFalse(exists("member-card-m1"))
        assertFalse(exists("member-card-workouts"))
    }
}

private fun androidx.compose.ui.test.SemanticsNodeInteraction.assertContentDescription(expected: String) {
    assertEquals(listOf(expected), fetchSemanticsNode().config[SemanticsProperties.ContentDescription])
}
