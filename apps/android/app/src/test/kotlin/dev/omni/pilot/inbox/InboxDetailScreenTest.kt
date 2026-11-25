package dev.omni.pilot.inbox

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class InboxDetailScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val path = "/branches/b1/me/notifications/n1"

    private fun vm() = InboxDetailViewModel(fake.api, "b1", ActingRole.member, "n1")

    private fun shown(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    @Test fun `opens the item and marks it read once`() {
        fake.on(
            "GET", path,
            Answer.ok(
                """{"id":"n1","kind":"appointment","title":"Moved","body":"Now at ten","target":{"kind":"appointment","id":"a1"},""" +
                    """"created_at":"2026-10-29T10:00:00Z","read_at":null}""",
            ),
        )
        fake.on("POST", "$path/read", Answer.ok("""{"id":"n1","read_at":"2026-10-29T10:05:00Z"}"""))
        val vm = vm()
        val visible = mutableStateOf(true)
        rule.setOmni { if (visible.value) InboxDetailScreen(vm, onOpenHome = {}, onOpenMember = {}) }
        rule.waitUntil(5_000) { shown("Moved") }
        rule.onNodeWithText("Now at ten").assertExists()
        rule.waitUntil(5_000) { fake.requestsTo("POST", "$path/read").isNotEmpty() }
        val read = fake.requestsTo("POST", "$path/read")
        assertEquals(1, read.size)
        assertTrue(read[0].headers["idempotency-key"]!!.isNotEmpty())
        assertEquals("member", read[0].headers["x-acting-role"])

        // A second composition over the same model neither reads nor marks again.
        visible.value = false
        rule.waitForIdle()
        visible.value = true
        rule.waitUntil(5_000) { shown("Moved") }
        rule.waitForIdle()
        assertEquals(1, fake.requestsTo("POST", "$path/read").size)
        assertEquals(1, fake.requestsTo("GET", path).size)
    }

    @Test fun `an item that is already read is not marked`() {
        fake.on(
            "GET", path,
            Answer.ok(
                """{"id":"n1","kind":"appointment","title":"Old","body":"Done","target":{"kind":"appointment","id":"a1"},""" +
                    """"created_at":"2026-10-29T10:00:00Z","read_at":"2026-10-29T10:01:00Z"}""",
            ),
        )
        rule.setOmni { InboxDetailScreen(vm(), onOpenHome = {}, onOpenMember = {}) }
        rule.waitUntil(5_000) { shown("Old") }
        rule.waitForIdle()
        assertTrue(fake.requestsTo("POST", "$path/read").isEmpty())
    }

    // Review Focus name: "a tap for a notification the account cannot read shows inbox.gone" (a dot is illegal in a JVM method name).
    @Test fun `a tap for a notification the account cannot read shows inbox_gone`() {
        fake.on("GET", path, Answer.problem(404, "NOT_FOUND"))
        rule.setOmni { InboxDetailScreen(vm(), onOpenHome = {}, onOpenMember = {}) }
        rule.waitUntil(5_000) { shown(hebrew(K.INBOX_GONE)) }
        assertTrue(fake.requestsTo("POST", "$path/read").isEmpty())
        assertTrue(!shown("Moved"))
    }

    private fun item(kind: String, id: String) =
        Answer.ok(
            """{"id":"n1","kind":"appointment","title":"Moved","body":"Now at ten","target":{"kind":"$kind","id":"$id"},""" +
                """"created_at":"2026-10-29T10:00:00Z","read_at":"2026-10-29T10:01:00Z"}""",
        )

    @Test fun `an appointment target shows the open button and opens it`() {
        fake.on("GET", path, item("appointment", "a1"))
        var opened: String? = null
        rule.setOmni { InboxDetailScreen(vm(), onOpenHome = {}, onOpenMember = {}, onOpenAppointment = { opened = it }) }
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("inbox-open")).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithText(hebrew(K.APPOINTMENTS_OPEN_FROM_INBOX)).assertExists()
        rule.onNodeWithTag("inbox-open").performClick()
        assertEquals("a1", opened)
    }

    @Test fun `a tour target shows the open-tour button for staff and opens it`() {
        fake.on("GET", path, item("tour", "t1"))
        var opened: String? = null
        rule.setOmni { InboxDetailScreen(InboxDetailViewModel(fake.api, "b1", ActingRole.receptionist, "n1"), onOpenHome = {}, onOpenMember = {}, onOpenTour = { opened = it }) }
        rule.waitUntil(5_000) { shownTag("inbox-open-tour") }
        rule.onNodeWithText(hebrew(K.TOURS_OPEN)).assertExists()
        assertTrue("a tour is no appointment", !shownTag("inbox-open"))
        rule.onNodeWithTag("inbox-open-tour").performClick()
        assertEquals("t1", opened)
    }

    @Test fun `a member target shows no button`() {
        fake.on("GET", path, item("member", "m1"))
        rule.setOmni { InboxDetailScreen(vm(), onOpenHome = {}, onOpenMember = {}, onOpenAppointment = {}) }
        rule.waitUntil(5_000) { shown("Moved") }
        rule.waitForIdle()
        assertTrue(rule.onAllNodes(hasTestTag("inbox-open")).fetchSemanticsNodes().isEmpty())
        assertTrue(!shown(hebrew(K.APPOINTMENTS_OPEN_FROM_INBOX)))
    }

    @Test fun `an account notice about a staff person is shown like any other and opens nothing`() {
        fake.on(
            "GET", path,
            Answer.ok(
                """{"id":"n1","kind":"account","title":"Details changed","body":"A manager changed your details","target":{"kind":"staff","id":"s1"},""" +
                    """"created_at":"2026-10-29T10:00:00Z","read_at":null}""",
            ),
        )
        fake.on("POST", "$path/read", Answer.ok("""{"id":"n1","read_at":"2026-10-29T10:05:00Z"}"""))
        rule.setOmni { InboxDetailScreen(InboxDetailViewModel(fake.api, "b1", ActingRole.trainer, "n1"), onOpenHome = {}, onOpenMember = {}) }
        rule.waitUntil(5_000) { shown("Details changed") }
        rule.onNodeWithText("A manager changed your details").assertExists()
        for (t in listOf("inbox-open", "inbox-open-home", "inbox-open-member", "inbox-open-tour", "inbox-open-request")) assertTrue(t, !shownTag(t))
    }

    private fun shownTag(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    @Test fun `an old couple request notice shows no Home button for a member`() {
        fake.on("GET", path, item("couple_request", "r1"))
        rule.setOmni { InboxDetailScreen(vm(), onOpenHome = {}, onOpenMember = {}) }
        rule.waitUntil(5_000) { shown("Moved") }
        rule.waitForIdle()
        assertTrue(!shownTag("inbox-open-home"))
        assertTrue(!shownTag("inbox-open-member"))
    }

    @Test fun `a member notice opens the member page for staff`() {
        fake.on("GET", path, item("member", "m1"))
        var opened: String? = null
        val staff = InboxDetailViewModel(fake.api, "b1", ActingRole.manager, "n1")
        rule.setOmni { InboxDetailScreen(staff, onOpenHome = {}, onOpenMember = { opened = it }) }
        rule.waitUntil(5_000) { shownTag("inbox-open-member") }
        assertTrue(!shownTag("inbox-open-home"))
        rule.onNodeWithTag("inbox-open-member").performClick()
        rule.waitUntil(5_000) { opened != null }
        assertEquals("m1", opened)
    }

    private fun stubCouple() = fake.on(
        "GET", "/branches/b1/couples/c1",
        Answer.ok(
            """{"id":"c1","member_a":{"member_id":"m7","display_name":"Dana"},"member_b":{"member_id":"m8","display_name":"Lior"},""" +
                """"linked_at":"2026-10-01T08:00:00.000Z","unlinked_at":null,"version":4}""",
        ),
    )

    private fun memberJson(id: String) =
        """{"id":"$id","branch_id":"b1","display_name":"Dana","form_of_address":"feminine","phone_e164":"+972501234567","active":true,""" +
            """"membership_expires_on":null,"membership_current":true,"bookable":true,"admission_state":"registered","assigned_trainer":null,""" +
            """"credit":null,"couples_credit":null,"counselling_credit":null,"assigned_consultant":null,"couple_id":null,"partner":null,"version":7}"""

    // D500: the first partner's card may be hidden (its number moved to staff); the notice then opens the other partner.
    @Test fun `a couple notice opens the second member when the first card is hidden`() {
        fake.on("GET", path, item("couple", "c1"))
        stubCouple()
        fake.on("GET", "/branches/b1/members/m7", Answer.problem(404, "NOT_FOUND"))
        var opened: String? = null
        val staff = InboxDetailViewModel(fake.api, "b1", ActingRole.receptionist, "n1")
        rule.setOmni { InboxDetailScreen(staff, onOpenHome = {}, onOpenMember = { opened = it }) }
        rule.waitUntil(5_000) { shownTag("inbox-open-member") }
        rule.onNodeWithTag("inbox-open-member").performClick()
        rule.waitUntil(5_000) { opened != null }
        assertEquals("m8", opened)
    }

    @Test fun `a couple notice opens the first member for staff`() {
        fake.on("GET", path, item("couple", "c1"))
        stubCouple()
        fake.on("GET", "/branches/b1/members/m7", Answer.ok(memberJson("m7")))
        var opened: String? = null
        val staff = InboxDetailViewModel(fake.api, "b1", ActingRole.receptionist, "n1")
        rule.setOmni { InboxDetailScreen(staff, onOpenHome = {}, onOpenMember = { opened = it }) }
        rule.waitUntil(5_000) { shownTag("inbox-open-member") }
        rule.onNodeWithTag("inbox-open-member").performClick()
        rule.waitUntil(5_000) { opened != null }
        assertEquals("m7", opened)
    }

    // A credit request notice (plan 34, D327): staff open the request; a member never sees the button.
    @Test fun `staff on a credit request notice see the open request button and it opens the request`() {
        fake.on("GET", path, item("credit_request", "r1"))
        var opened: String? = null
        val staff = InboxDetailViewModel(fake.api, "b1", ActingRole.manager, "n1")
        rule.setOmni { InboxDetailScreen(staff, onOpenHome = {}, onOpenMember = {}, onOpenRequest = { opened = it }) }
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("inbox-open-request")).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithText(hebrew(K.REQUESTS_OPEN)).assertExists()
        rule.onNodeWithTag("inbox-open-request").performClick()
        assertEquals("r1", opened)
    }

    @Test fun `a member never sees the open request button`() {
        fake.on("GET", path, item("credit_request", "r1"))
        rule.setOmni { InboxDetailScreen(vm(), onOpenHome = {}, onOpenMember = {}, onOpenRequest = {}) }
        rule.waitUntil(5_000) { shown("Moved") }
        rule.waitForIdle()
        assertTrue(rule.onAllNodes(hasTestTag("inbox-open-request")).fetchSemanticsNodes().isEmpty())
    }

    @Test fun `there is no Back button, Android back is left to the host`() {
        fake.on(
            "GET", path,
            Answer.ok(
                """{"id":"n1","kind":"appointment","title":"Moved","body":"Now at ten","target":{"kind":"appointment","id":"a1"},""" +
                    """"created_at":"2026-10-29T10:00:00Z","read_at":null}""",
            ),
        )
        fake.on("POST", "$path/read", Answer.ok("""{"id":"n1","read_at":"2026-10-29T10:05:00Z"}"""))
        val vm = vm()
        rule.setOmni { InboxDetailScreen(vm, onOpenHome = {}, onOpenMember = {}) }
        rule.waitUntil(5_000) { shown("Moved") }
        rule.onNodeWithTag("inbox-back").assertDoesNotExist()
    }
}
