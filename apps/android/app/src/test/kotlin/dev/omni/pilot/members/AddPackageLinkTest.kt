package dev.omni.pilot.members

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import java.time.LocalDate
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The couples sale to an unlinked member: the partner picker, the centred link window (D278) and the one send (D316). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class AddPackageLinkTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val packages = "/branches/b1/members/m1/packages"
    private var done = 0

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun row(id: String, name: String, coupled: Boolean = false) =
        MemberFixtures.member().replace(""""id":"m1"""", """"id":"$id"""").replace("Dana", name)
            .replace(""""couple_id":null""", if (coupled) """"couple_id":"c9"""" else """"couple_id":null""")

    private fun show(trainer: String? = "s1"): AddPackageModel {
        fake.on("GET", "/branches/b1/price-list", Answer.ok(
            """{"prices":[{"price_id":"c1","kind":"couples","size":12,"level":2,"price_minor":200000,"version":1}]}""",
        ))
        fake.on("GET", "/branches/b1/members", page(listOf(row("m1", "Dana"), row("m2", "Lior"), row("m3", "Gili", coupled = true))))
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberPageFixtures.json(trainer = trainer)))
        val member = MemberPageFixtures.member(trainer = trainer)
        val acting = ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meAllowing(ActingRole.manager, "members.couples", "packages.sell"))
        val model = AddPackageModel(fake.api, acting, appScope(), { member }, "personal", emptyList(), { true }, today = LocalDate.of(2026, 11, 3), newKey = { "k".repeat(32) })
        rule.setOmni { AddPackageDialog(model, member, onDone = { done++ }, onDismiss = {}) }
        rule.waitUntil(5_000) { exists("package-dialog") }
        rule.onNodeWithTag("package-kind-couples").performClick()
        rule.waitUntil(5_000) { exists("package-price-c1") && exists("member-m2") }
        rule.onNodeWithTag("package-price-c1").performScrollTo().performClick()
        return model
    }

    @Test fun `a press without a partner shows the choose line under the picker and sends nothing`() {
        show()
        rule.onNodeWithTag("package-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("package-partner-error") }
        rule.onNodeWithTag("package-partner-error").assertTextEquals(hebrew(K.PARTNER_CHOOSE))
        assertFalse(exists("package-link-dialog"))
        assertTrue(fake.requestsTo("POST", packages).isEmpty())
    }

    @Test fun `the picker lists the trainer's members and says why one cannot be picked`() {
        show()
        rule.onNodeWithTag("package-partner-note").assertTextEquals(hebrew(K.PARTNER_SAME_TRAINER))
        assertTrue(exists("member-m3"))
        val asked = fake.requestsTo("GET", "/branches/b1/members").map { MemberFixtures.query(it.query) }
        assertTrue(asked.all { it["assigned_trainer_id"] == "s1" })
    }

    @Test fun `a press with a partner opens the window naming both, and confirming sends the sale with the partner`() {
        fake.on("POST", packages, Answer.ok("""{"package":${MemberPageFixtures.packageJson(kind = "couples")},"member":${MemberPageFixtures.json()}}"""))
        show()
        rule.onNodeWithTag("member-m2").performScrollTo().performClick()
        rule.onNodeWithTag("package-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("package-link-dialog") }
        rule.onNodeWithTag("package-link-summary").assertTextEquals(hebrew(K.PARTNER_SUMMARY, "a" to "Dana", "b" to "Lior"))
        assertTrue(fake.requestsTo("POST", packages).isEmpty())
        rule.onNodeWithTag("package-link-confirm").performClick()
        rule.waitUntil(5_000) { done == 1 }
        val body = Json.parseToJsonElement(fake.requestsTo("POST", packages).single().body).jsonObject
        assertEquals("m2", body["partner_member_id"]!!.jsonPrimitive.content)
        assertEquals("1", body["expected_partner_version"]!!.jsonPrimitive.content)
    }

    @Test fun `a refusal keeps the window open with the error`() {
        fake.on("POST", packages, Answer.problem(409, "MEMBER_ALREADY_LINKED"))
        show()
        rule.onNodeWithTag("member-m2").performScrollTo().performClick()
        rule.onNodeWithTag("package-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("package-link-dialog") }
        rule.onNodeWithTag("package-link-confirm").performClick()
        rule.waitUntil(5_000) { exists("package-link-error") }
        assertTrue(exists("package-link-dialog"))
        assertEquals(0, done)
    }

    @Test fun `the partner search field carries the star while a couples sale has no linked partner`() {
        show()
        rule.onNodeWithTag("member-search", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("package-partner-note", useUnmergedTree = true).assertNotStarred()
        rule.onNodeWithTag("package-price-label", useUnmergedTree = true).assertStarred()
    }
}
