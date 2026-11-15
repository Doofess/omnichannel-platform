package dev.omni.pilot.branch

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.staff.StaffFixtures
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.dialogBack
import dev.omni.pilot.testing.setOmni
import java.time.LocalDate
import okhttp3.OkHttpClient
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class BranchTabScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    // Every picture answers 404: the tiles show their fallback and no request leaves the test.
    private val images = RemoteImages(
        OkHttpClient.Builder().addInterceptor { c ->
            okhttp3.Response.Builder().request(c.request()).protocol(okhttp3.Protocol.HTTP_1_1).code(404).message("m")
                .body(ByteArray(0).toResponseBody(null)).build()
        }.build(),
    )
    private val links = object : ExternalLinks {
        override fun open(url: String) = true
        override fun dial(telUrl: String) = true
    }
    private val opened = mutableListOf<String>()
    private val today = LocalDate.of(2026, 11, 2)

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun show(gallery: Boolean = false, edit: BranchEditActions? = null) {
        val json = BranchFixtures.json().let {
            if (gallery) it.replace("\"gallery\":[]", "\"gallery\":[${BranchFixtures.media("g0")},${BranchFixtures.media("g1")}]") else it
        }
        fake.on("GET", BranchFixtures.PATH, Answer.ok(json))
        fake.on("GET", BranchFixtures.TEAM, BranchFixtures.teamAnswer(BranchFixtures.teamRow("s1", "Noa"), BranchFixtures.teamRow("s2", "Avi")))
        val branch = BranchModel(fake.api, "b1", { 0L }, kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined))
        val team = TeamModel(fake.api, StaffFixtures.acting(fake, ActingRole.member), { 0L })
        rule.setOmni(Lang.he) {
            BranchTabScreen(
                branch = branch, team = team, lang = Lang.he, today = today, images = images, links = links,
                onOpenCard = { opened += it },
                edit = edit,
            )
        }
    }

    @Test fun `the tab shows the branch page with the team list in it, and a row calls onOpenCard with its id`() {
        show()
        rule.waitUntil(5_000) { exists("branch-hours") && exists("team-row-s1") && exists("team-row-s2") }
        assertTrue(exists("branch-tab"))
        rule.onNodeWithTag("team-row-s2").performScrollTo().performClick()
        assertEquals(listOf("s2"), opened)
    }

    @Test fun `it reads the branch and the team once when it opens`() {
        show()
        rule.waitUntil(5_000) { exists("team-row-s1") }
        assertEquals(1, fake.requestsTo("GET", BranchFixtures.PATH).size)
        assertEquals(1, fake.requestsTo("GET", BranchFixtures.TEAM).size)
        assertFalse(exists("gallery-popup"))
    }

    @Test fun `a gallery tap pops the picture out over the tab at that picture and a tap on the scrim returns to the tab`() {
        show(gallery = true)
        rule.waitUntil(5_000) { exists("gallery-1") }
        rule.onNodeWithTag("gallery-1").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("gallery-popup-page-1") }
        assertTrue(exists("branch-tab"))
        assertFalse(exists("viewer-close"))
        rule.onNodeWithTag("gallery-popup-scrim").performTouchInput { click(Offset(8f, 8f)) }
        rule.waitUntil(5_000) { !exists("gallery-popup") }
        assertTrue(exists("branch-hours"))
    }

    @Test fun `an open gallery popup hides the tab behind it from accessibility services`() {
        show(gallery = true)
        rule.waitUntil(5_000) { exists("gallery-1") && exists("team-row-s1") }
        rule.onNodeWithTag("gallery-1").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("gallery-popup") }
        rule.onNodeWithTag("team-row-s1").assertDoesNotExist()
        rule.dialogBack()
        rule.waitUntil(5_000) { !exists("gallery-popup") }
        assertTrue(exists("team-row-s1"))
    }

    // The edit buttons (plan 37b ruling 18) ---------------------------------------------------------------------------

    private fun acting(role: ActingRole) =
        dev.omni.pilot.appointments.ActingContext(
            fake.api, "b1", role,
            dev.omni.pilot.requests.RequestFixtures.me(role, "s9", *dev.omni.pilot.staff.rolePermissions(role).toTypedArray()),
        )

    @Test fun `a manager sees the one edit button after the contact buttons and it opens the edit page`() {
        val calls = mutableListOf<String>()
        show(edit = BranchEditActions(info = { calls += "info" }))
        rule.waitUntil(5_000) { exists("branch-hours") }
        assertTrue(exists("branch-edit-open-info"))
        assertFalse(exists("branch-edit-open-gallery"))
        assertFalse(exists("branch-edit-open-location"))
        rule.onNodeWithTag("branch-edit-open-info").performScrollTo().performClick()
        assertEquals(listOf("info"), calls)
    }

    @Test fun `without edit rights the tab has no edit button`() {
        show(edit = null)
        rule.waitUntil(5_000) { exists("branch-hours") }
        for (tag in listOf("branch-edit-open-info", "branch-edit-open-gallery", "branch-edit-open-location")) assertFalse(tag, exists(tag))
    }

    @Test fun `the edit buttons follow branch hours_and_info from the permission matrix, not a role name`() {
        for (role in ActingRole.entries) {
            val expected = "branch.hours_and_info" in dev.omni.pilot.staff.rolePermissions(role)
            assertEquals(role.name, expected, branchEditOffered(acting(role)))
        }
        assertTrue(branchEditOffered(acting(ActingRole.manager)))
        assertTrue(branchEditOffered(acting(ActingRole.vice_manager)))
        assertFalse("a fitness manager lacks branch.hours_and_info", branchEditOffered(acting(ActingRole.fitness_manager)))
        assertFalse(branchEditOffered(acting(ActingRole.trainer)))
        assertFalse(branchEditOffered(acting(ActingRole.receptionist)))
        assertFalse(branchEditOffered(acting(ActingRole.member)))
    }
}
