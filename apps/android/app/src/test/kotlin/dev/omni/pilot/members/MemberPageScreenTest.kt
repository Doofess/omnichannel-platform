package dev.omni.pilot.members

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Key
import dev.omni.pilot.appointments.colourNameKey
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.staff.StaffFixtures
import dev.omni.pilot.calendar.dateText
import dev.omni.pilot.calendar.longDate
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import java.time.LocalDate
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
class MemberPageScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val openedAppointments = mutableListOf<String>()
    private val openedMembers = mutableListOf<String>()
    private var booked = 0

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun texts(n: SemanticsNodeInteraction) =
        n.fetchSemanticsNode().config[SemanticsProperties.Text].joinToString("") { it.text }

    private fun y(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().positionInRoot.y

    private fun program(role: ActingRole, member: String, upcoming: List<String>, me: dev.omni.pilot.api.model.Me = MemberFixtures.meFor(role)): MemberPageViewModel {
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(member))
        fake.on("GET", "/branches/b1/appointments", page(upcoming))
        fake.on("GET", "/branches/b1/members/m1/packages", page(emptyList()))
        fake.on("GET", "/branches/b1/me/card", Answer.ok(StaffFixtures.cardOk))
        return MemberPageViewModel(fake.api, ActingContext(fake.api, "b1", role, me), appScope(), "m1")
    }

    private fun show(
        role: ActingRole = ActingRole.manager,
        member: String = MemberPageFixtures.json(),
        upcoming: List<String> = emptyList(),
        me: dev.omni.pilot.api.model.Me = MemberFixtures.meFor(role),
        lang: Lang = Lang.he,
    ) {
        val vm = program(role, member, upcoming, me)
        rule.setOmni(lang) {
            MemberPageScreen(
                vm,
                onOpenAppointment = { openedAppointments += it },
                onOpenMember = { openedMembers += it },
                onBook = { booked++ },
            )
        }
        rule.waitUntil(5_000) { exists("section-upcoming") || exists("member-error") }
    }

    @Test fun `manager sees the sections in order`() {
        show(member = MemberPageFixtures.json(partner = "m2" to "Gili"))
        val order = listOf("section-state", "section-membership", "section-trainer", "section-partner", "section-upcoming", "member-book")
        for (tag in order) assertTrue("$tag exists", exists(tag))
        val ys = order.map { y(it) }
        assertEquals(ys.sorted(), ys)
        assertTrue(exists("member-page"))
    }

    @Test fun `trainer line and consultant line follow the gates`() {
        show(member = MemberPageFixtures.json(consultant = "c1"))
        rule.onNodeWithTag("member-trainer").assertTextContains(hebrew(K.MEMBER_TRAINER, "name" to "Noa"), substring = true)
        rule.onNodeWithTag("member-consultant").assertTextContains(hebrew(K.MEMBER_CONSULTANT, "name" to "Gal"), substring = true)
        assertTrue(exists("reassign-open"))
        assertTrue(exists("consultant-open"))
        for ((tag, key) in listOf("reassign-open" to K.REASSIGN_ACTION, "consultant-open" to K.CONSULTANT_ACTION)) {
            rule.onNodeWithTag(tag).assertContentDescriptionEquals(hebrew(key))
            assertFalse(rule.onNodeWithTag(tag).fetchSemanticsNode().config.contains(androidx.compose.ui.semantics.SemanticsProperties.Text))
        }
    }

    @Test fun `the three pencils carry their own labels`() {
        show(member = MemberPageFixtures.json(nameHe = "דנה", nameEn = "Dana", consultant = "c1"), me = meOther())
        for (key in listOf(K.DETAILS_EDIT, K.REASSIGN_ACTION, K.CONSULTANT_ACTION)) {
            assertEquals(hebrew(key), 1, rule.onAllNodes(hasContentDescription(hebrew(key))).fetchSemanticsNodes().size)
        }
    }

    @Test fun `a trainer sees neither the consultant line nor the trainer buttons`() {
        show(role = ActingRole.trainer, member = MemberPageFixtures.json(consultant = "c1"))
        assertFalse(exists("member-consultant"))
        assertFalse(exists("reassign-open"))
        assertFalse(exists("consultant-open"))
        assertTrue(exists("member-book"))
    }

    @Test fun `inactive shows the inactive word and no book button`() {
        show(member = MemberPageFixtures.json(active = false))
        rule.onNodeWithTag("member-inactive").assertTextEquals(hebrew(K.MEMBER_BADGE_INACTIVE))
        assertFalse(exists("member-active"))
        assertFalse(exists("member-book"))
    }

    @Test fun `an active member shows the active badge and no inactive one`() {
        show(member = MemberPageFixtures.json(active = true))
        rule.onNodeWithTag("member-active").assertTextEquals(hebrew(K.MEMBER_BADGE_ACTIVE))
        assertFalse(exists("member-inactive"))
    }

    @Test fun `a feminine member's inactive badge reads the feminine form`() {
        show(member = MemberPageFixtures.json(active = false, form = "feminine"))
        rule.onNodeWithTag("member-inactive").assertTextEquals("לא פעילה")
    }

    @Test fun `the expiry reads as words`() {
        var expected = ""
        val vm = program(ActingRole.manager, MemberPageFixtures.json(expires = "2027-12-01"), emptyList())
        rule.setOmni {
            expected = hebrew(K.MEMBER_EXPIRES, "date" to longDate(LocalDate.of(2027, 12, 1)))
            MemberPageScreen(vm, onOpenAppointment = {}, onOpenMember = {}, onBook = {})
        }
        rule.waitUntil(5_000) { exists("member-expires") }
        val shown = texts(rule.onNodeWithTag("member-expires"))
        assertEquals(expected, shown)
        assertFalse(shown.contains("2027-12-01"))
        assertTrue(shown.contains("\u20662027\u2069"))
    }

    @Test fun `upcoming rows name the provider and open the appointment`() {
        show(upcoming = listOf(MemberFixtures.appointment("a1")))
        rule.onNodeWithTag("appt-row-a1").performScrollTo()
        val row = texts(rule.onNodeWithTag("appt-row-a1"))
        assertTrue(row, row.contains("Noa"))
        assertFalse(row, row.contains("Dana"))
        rule.onNodeWithTag("appt-row-a1").performClick()
        assertEquals(listOf("a1"), openedAppointments)
    }

    @Test fun `no upcoming says so`() {
        show()
        rule.onNodeWithTag("upcoming-empty").performScrollTo().assertTextEquals(hebrew(K.APPOINTMENTS_EMPTY_UPCOMING))
    }

    @Test fun `book opens the booking for the member`() {
        show()
        rule.onNodeWithTag("member-book").performScrollTo().performClick()
        assertEquals(1, booked)
    }

    @Test fun `a trainer gets no book button on another trainer's trainee`() {
        show(role = ActingRole.trainer, member = MemberPageFixtures.json(trainer = "s2"))
        assertTrue(exists("section-trainer"))
        assertFalse(exists("member-book"))
    }

    @Test fun `the partner row opens the partner's page`() {
        show(member = MemberPageFixtures.json(partner = "m2" to "Gili"))
        rule.onNodeWithTag("member-partner").performScrollTo()
        rule.onNodeWithTag("member-partner").assertTextContains(hebrew(K.MEMBER_PARTNER, "name" to "Gili"), substring = true)
        assertFalse(exists("partner-link"))
        assertTrue(exists("partner-unlink"))
        rule.onNodeWithTag("member-partner").performClick()
        assertEquals(listOf("m2"), openedMembers)
    }

    @Test fun `no partner and a trainer offers the link`() {
        show(role = ActingRole.consultant)
        rule.onNodeWithTag("member-no-partner").assertTextContains(hebrew(K.MEMBER_NO_PARTNER), substring = true)
        assertTrue(exists("partner-link"))
        assertFalse(exists("partner-unlink"))
    }

    @Test fun `no partner and no trainer says a trainer is needed first`() {
        show(role = ActingRole.consultant, member = MemberPageFixtures.json(trainer = null))
        rule.onNodeWithTag("partner-need-trainer").assertTextContains(hebrew(K.PARTNER_NEED_TRAINER), substring = true)
        assertFalse(exists("partner-link"))
    }

    @Test fun `a failed read shows only the error banner`() {
        fake.on("GET", "/branches/b1/members/m1", Answer.problem(500, "INTERNAL"))
        val vm = MemberPageViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(), "m1")
        rule.setOmni { MemberPageScreen(vm, onOpenAppointment = {}, onOpenMember = {}, onBook = {}) }
        rule.waitUntil(5_000) { exists("member-error") }
        assertFalse(exists("section-state"))
        assertFalse(exists("member-book"))
    }

    @Test fun `a giver sees the give button, an asker the ask button, whoever is inactive or has no trainer`() {
        show(member = MemberPageFixtures.json(active = false, trainer = null), me = MemberFixtures.meAllowing(ActingRole.manager, "credits.grant_free_workout", "credits.request_free_workout"))
        assertTrue(exists("member-free-give"))
        assertFalse("a giver does not ask", exists("member-free-ask"))
        rule.onNodeWithTag("member-free-give").assertTextEquals(hebrew(K.FREE_GIVE))
    }

    @Test fun `an asker sees only the ask button`() {
        show(role = ActingRole.trainer, me = MemberFixtures.meAllowing(ActingRole.trainer, "credits.request_free_workout"))
        assertTrue(exists("member-free-ask"))
        assertFalse(exists("member-free-give"))
        rule.onNodeWithTag("member-free-ask").assertTextEquals(hebrew(K.FREE_ASK))
    }

    @Test fun `no free workout button without either permission`() {
        show(role = ActingRole.trainer, me = MemberFixtures.meAllowing(ActingRole.trainer))
        assertFalse(exists("member-free-give") || exists("member-free-ask"))
    }

    @Test fun `the give button opens the window`() {
        show(me = MemberFixtures.meAllowing(ActingRole.manager, "credits.grant_free_workout"))
        rule.onNodeWithTag("member-free-give").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("free-dialog") }
        assertFalse("no couples choice without a partner", exists("free-kind"))
    }

    private val membershipTags = listOf("membership-activate", "membership-deactivate", "membership-expiry", "membership-client-number")

    @Test fun `a receptionist sees the client number and no membership buttons`() {
        show(role = ActingRole.receptionist, member = MemberPageFixtures.json(clientNumber = "12345"))
        assertTrue(exists("section-membership"))
        rule.onNodeWithTag("member-client-number").assertTextContains(hebrew(K.MEMBER_ADMIN_CLIENT_NUMBER_LINE, "number" to "12345"), substring = true)
        for (tag in membershipTags) assertFalse(tag, exists(tag))
    }

    @Test fun `a manager sees activate on an inactive member, deactivate on an active one, expiry and correct client number`() {
        var served = MemberPageFixtures.json(active = false, clientNumber = "12345")
        fake.on("GET", "/branches/b1/members/m1") { Answer.ok(served) }
        show(member = served)
        assertTrue(exists("membership-activate"))
        assertFalse(exists("membership-deactivate"))
        rule.onNodeWithTag("membership-activate").assertTextEquals(hebrew(K.MEMBER_ADMIN_ACTIVATE))
        assertTrue(exists("membership-expiry"))
        assertTrue(exists("membership-client-number"))
        rule.onNodeWithTag("member-client-number").assertTextContains(hebrew(K.MEMBER_ADMIN_CLIENT_NUMBER_LINE, "number" to "12345"), substring = true)
        // Another manager activates them: the page reads again and the button turns around.
        served = MemberPageFixtures.json(active = true, clientNumber = "12345", version = 2)
        rule.waitUntil(5_000) { MemberChanges.subscribers.value > 0 }
        MemberChanges.changed("m1")
        rule.waitUntil(5_000) { exists("membership-deactivate") }
        assertFalse(exists("membership-activate"))
        rule.onNodeWithTag("membership-deactivate").assertTextEquals(hebrew(K.MEMBER_ADMIN_DEACTIVATE))
    }

    @Test fun `a fitness manager sees none of the three`() {
        show(role = ActingRole.fitness_manager, member = MemberPageFixtures.json(clientNumber = "12345"))
        for (tag in membershipTags) assertFalse(tag, exists(tag))
        assertTrue("the client number line still shows", exists("member-client-number"))
    }

    @Test fun `no client number and no buttons leaves no membership section`() {
        show(role = ActingRole.receptionist)
        assertFalse(exists("section-membership"))
        assertFalse(exists("member-client-number"))
    }

    @Test fun `the state section keeps its inactive and expiry lines`() {
        show(member = MemberPageFixtures.json(active = false, expires = "2027-12-01"))
        assertTrue(exists("member-inactive"))
        assertTrue(exists("member-expires"))
    }

    @Test fun `the activate button opens its window and the window sends the reason`() {
        fake.on("POST", "/branches/b1/members/m1/activity", Answer.ok(MemberPageFixtures.json(active = true, version = 2)))
        show(member = MemberPageFixtures.json(active = false, version = 1))
        rule.onNodeWithTag("membership-activate").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("activity-dialog") }
        rule.onNodeWithTag("activity-reason").performTextInput("paid")
        rule.onNodeWithTag("activity-confirm").performClick()
        rule.waitUntil(5_000) { !exists("activity-dialog") }
        val sent = fake.requestsTo("POST", "/branches/b1/members/m1/activity")
        assertEquals(1, sent.size)
        assertTrue(sent[0].body.contains(""""active":true"""))
    }

    @Test fun `the expiry and client number buttons open their windows`() {
        show(member = MemberPageFixtures.json(clientNumber = "12345"))
        rule.onNodeWithTag("membership-expiry").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("expiry-dialog") }
        assertTrue(exists("expiry-date"))
        assertTrue(exists("expiry-no-expiry"))
    }

    @Test fun `a pasted client number with a dash keeps its five digits`() {
        show(member = MemberPageFixtures.json(clientNumber = "12345"))
        rule.onNodeWithTag("membership-client-number").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("client-number-dialog") }
        rule.onNodeWithTag("client-number-input").performTextInput("54-321")
        val text = rule.onNodeWithTag("client-number-input").fetchSemanticsNode().config[SemanticsProperties.EditableText].text
        assertEquals("54321", text)
    }

    @Test fun `the client number button opens its window`() {
        show(member = MemberPageFixtures.json(clientNumber = "12345"))
        rule.onNodeWithTag("membership-client-number").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("client-number-dialog") }
        assertTrue(exists("client-number-input"))
    }

    // ---- edit the names (L16, Task 9) ----

    private fun meOther() = MemberFixtures.meFor(ActingRole.manager).let { me -> me.copy(branches = me.branches.map { it.copy(member_id = "the-actor") }) }

    @Test fun `a manager sees the edit names button and it opens the window`() {
        // The fixture's own member id is m1, so the actor is given another one.
        show(member = MemberPageFixtures.json(nameHe = "דנה", nameEn = "Dana"), me = meOther())
        assertTrue(exists("member-edit-names"))
        rule.onNodeWithTag("member-edit-names").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("edit-names-dialog") }
        for (part in listOf("first-he", "last-he", "first-en", "last-en")) assertTrue(part, exists("edit-names-$part"))
    }

    @Test fun `a member acting as member sees no edit names action`() {
        show(role = ActingRole.member)
        assertFalse(exists("member-edit-names"))
    }

    @Test fun `staff on their own member record see no edit names action`() {
        show(me = MemberFixtures.meFor(ActingRole.manager).let { me -> me.copy(branches = me.branches.map { it.copy(member_id = "m1") }) })
        assertFalse(exists("member-edit-names"))
    }

    // ---- gender, age, birth date and email (D467) ----

    @Test fun `About shows age 26 for 2000-06-15 on 2026-06-15`() {
        var longBirth = ""
        val vm = program(ActingRole.manager, MemberPageFixtures.json(gender = "female", age = 26, birthDate = "2000-06-15", email = "dana@example.com"), emptyList())
        rule.setOmni {
            longBirth = longDate(LocalDate.of(2000, 6, 15))
            MemberPageScreen(vm, onOpenAppointment = {}, onOpenMember = {}, onBook = {})
        }
        rule.waitUntil(5_000) { exists("member-age") }
        rule.onNodeWithTag("member-age").performScrollTo().assertTextEquals(hebrew(K.MEMBER_CARD_AGE, "n" to 26))
        rule.onNodeWithTag("member-gender").performScrollTo().assertTextContains(hebrew(K.GENDER_FEMALE), substring = true)
        val birth = rule.onNodeWithTag("member-birth-date").performScrollTo()
        birth.assertTextContains(longBirth, substring = true)
        assertFalse("a date is never shown as ISO", texts(birth).contains("2000-06-15"))
    }

    @Test fun `About shows gender and age only when the member carries no birth_date or email`() {
        show(role = ActingRole.trainer, member = MemberPageFixtures.json(gender = "male", age = 31))
        assertTrue(exists("member-gender"))
        assertTrue(exists("member-age"))
        assertFalse(exists("member-birth-date"))
        assertFalse(exists("member-email"))
    }

    @Test fun `About shows the email as text with no edit action`() {
        show(member = MemberPageFixtures.json(email = "dana@example.com"))
        val email = rule.onNodeWithTag("member-email").performScrollTo()
        email.assertTextContains("dana@example.com", substring = true)
        email.assertHasNoClickAction()
        assertFalse(exists("member-edit-email"))
    }

    @Test fun `About lines read label colon value`() {
        show(member = MemberPageFixtures.json(gender = "female", birthDate = "2000-06-15", email = "dana@example.com"))
        rule.onNodeWithTag("member-gender").performScrollTo()
            .assertTextEquals(hebrew(K.COMMON_LABEL_VALUE, "label" to hebrew(K.DETAILS_GENDER), "value" to hebrew(K.GENDER_FEMALE)))
        rule.onNodeWithTag("member-email").performScrollTo()
            .assertTextEquals(hebrew(K.DETAILS_EMAIL) + ": ⁦dana@example.com⁩")
    }

    @Test fun `the colour row description reads label colon name`() {
        show(role = ActingRole.trainer, member = withColours(MemberPageFixtures.json(), trainee = """{"key":"green"}"""))
        rule.onNodeWithTag("member-trainee-colour").performScrollTo()
            .assertContentDescriptionEquals(hebrew(K.COLOUR_TRAINEE_ROW) + ": " + hebrew(colourNameKey(Key.GREEN)))
    }

    @Test fun `the edit details dialog has no email field`() {
        show(member = MemberPageFixtures.json(nameHe = "דנה", nameEn = "Dana", email = "dana@example.com"), me = meOther())
        rule.onNodeWithTag("member-edit-names").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("edit-names-dialog") }
        assertTrue(exists("edit-details-gender-female") && exists("edit-details-birth-date"))
        assertFalse(exists("edit-details-email"))
        assertFalse(exists("edit-details-address"))
        rule.onNodeWithTag("member-edit-names").assertContentDescriptionEquals(hebrew(K.DETAILS_EDIT))
        assertFalse(rule.onNodeWithTag("member-edit-names").fetchSemanticsNode().config.contains(SemanticsProperties.Text))
    }

    @Test fun `in English the edit pencil sits right of the member's name`() {
        show(member = MemberPageFixtures.json(nameHe = "דנה", nameEn = "Dana"), me = meOther(), lang = Lang.en)
        val name = rule.onNodeWithTag("member-name").getBoundsInRoot()
        val pencil = rule.onNodeWithTag("member-edit-names").getBoundsInRoot()
        assertTrue("pencil left ${pencil.left} >= name right ${name.right}", pencil.left >= name.right)
    }

    @Test fun `in Hebrew the edit pencil sits left of the name`() {
        show(member = MemberPageFixtures.json(nameHe = "דנה", nameEn = "Dana"), me = meOther())
        val name = rule.onNodeWithTag("member-name").getBoundsInRoot()
        val pencil = rule.onNodeWithTag("member-edit-names").getBoundsInRoot()
        assertTrue("pencil right ${pencil.right} <= name left ${name.left}", pencil.right <= name.left)
    }

    @Test fun `a 60-character name wraps and keeps the pencil 48 dp and displayed`() {
        val long = "Abcdefghi ".repeat(5) + "Abcdefghij"
        assertEquals(60, long.length)
        show(member = MemberPageFixtures.json(name = long, nameHe = long, nameEn = long), me = meOther())
        val pencil = rule.onNodeWithTag("member-edit-names")
        pencil.assertIsDisplayed().assertWidthIsEqualTo(48.dp).assertHeightIsEqualTo(48.dp)
        val name = rule.onNodeWithTag("member-name").getBoundsInRoot()
        assertTrue("the long name never runs under the pencil", pencil.getBoundsInRoot().right <= name.left)
        val root = rule.onRoot().getBoundsInRoot()
        assertTrue(pencil.getBoundsInRoot().right <= root.right && pencil.getBoundsInRoot().left >= root.left)
    }

    // ---- sign out of all devices and the number change (plan P2, Task 6) ----

    // The actor's own member record (the fixture's m1) shows no account buttons, so these pages belong to someone else.
    private fun meWith(vararg permissions: String) = MemberFixtures.meAllowing(ActingRole.manager, *permissions)
        .let { me -> me.copy(branches = me.branches.map { it.copy(member_id = "the-actor") }) }

    @Test fun `the account buttons show only with their permissions`() {
        show(me = meWith("members.sessions_revoke"))
        assertTrue(exists("member-revoke-sessions"))
        assertFalse(exists("member-recover"))
    }

    @Test fun `the number button needs accounts recover`() {
        show(me = meWith("accounts.recover"))
        assertTrue(exists("member-recover"))
        assertFalse(exists("member-revoke-sessions"))
    }

    @Test fun `no account buttons without the permissions`() {
        show(me = meWith("members.activity"))
        assertFalse(exists("member-revoke-sessions") || exists("member-recover"))
    }

    @Test fun `signing the member out of all devices sends the reason to the member path`() {
        fake.on("POST", "/branches/b1/members/m1/sessions/revoke", Answer.ok("""{"revoked_sessions":1,"revoked_devices":1}"""))
        show(me = meWith("members.sessions_revoke"))
        rule.onNodeWithTag("member-revoke-sessions").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("revoke-dialog") }
        rule.onNodeWithTag("revoke-reason").performTextInput("Lost phone")
        rule.onNodeWithTag("revoke-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { !exists("revoke-dialog") }
        assertEquals(1, fake.requestsTo("POST", "/branches/b1/members/m1/sessions/revoke").size)
    }

    @Test fun `a number change reads the member again`() {
        fake.on("POST", "/branches/b1/recoveries", Answer.ok("""{"recovery_id":"r1","state":"completed","revoked_sessions":0,"revoked_devices":0}"""))
        show(me = meWith("accounts.recover"))
        val before = fake.requestsTo("GET", "/branches/b1/members/m1").size
        rule.onNodeWithTag("member-recover").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("recovery-dialog") }
        rule.onNodeWithTag("recovery-phone").performTextReplacement("0509700002")
        rule.onNodeWithTag("recovery-id-checked").performScrollTo().performClick()
        rule.onNodeWithTag("recovery-reason").performTextInput("New SIM")
        rule.onNodeWithTag("recovery-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { !exists("recovery-dialog") }
        rule.waitUntil(5_000) { fake.requestsTo("GET", "/branches/b1/members/m1").size > before }
    }

    // Live check 2026-11-08: the read after a decision ran in the window's scope, which closing the window cancelled
    // mid-read. The member read is held until the window is gone, then its answer must still land.
    @Test fun `the member read after a number change lands even when it answers after the window closed`() {
        fake.on("POST", "/branches/b1/recoveries", Answer.ok("""{"recovery_id":"r1","state":"completed","revoked_sessions":0,"revoked_devices":0}"""))
        show(me = meWith("accounts.recover"))
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberPageFixtures.json(name = "Dana Cohen", version = 2)))
        val reload = fake.hold("GET", "/branches/b1/members/m1")
        rule.onNodeWithTag("member-recover").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("recovery-dialog") }
        rule.onNodeWithTag("recovery-phone").performTextReplacement("0509700002")
        rule.onNodeWithTag("recovery-id-checked").performScrollTo().performClick()
        rule.onNodeWithTag("recovery-reason").performTextInput("New SIM")
        rule.onNodeWithTag("recovery-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { reload.isReached }
        rule.waitUntil(5_000) { !exists("recovery-dialog") }
        reload.release()
        rule.waitUntil(5_000) { rule.onAllNodes(hasText("Dana Cohen", substring = true)).fetchSemanticsNodes().isNotEmpty() }
    }

    // The dot sits inside the merged row, so only the unmerged tree has it.
    private fun existsUnmerged(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    private fun withColours(json: String, trainee: String? = null, couple: String? = null): String =
        json.removeSuffix("}") + (trainee?.let { ""","trainee_colour":$it""" } ?: "") + (couple?.let { ""","couple_colour":$it""" } ?: "") + "}"

    @Test fun traineeColourRowShowsForTheTrainer() {
        show(role = ActingRole.trainer, member = withColours(MemberPageFixtures.json(), trainee = """{"key":"green"}"""))
        rule.onNodeWithTag("member-trainee-colour").performScrollTo()
        rule.onNodeWithTag("member-trainee-colour").assertTextContains(hebrew(K.COLOUR_TRAINEE_ROW), substring = true)
        rule.onNodeWithTag("member-trainee-colour").assertTextContains(hebrew(colourNameKey(Key.GREEN)), substring = true)
        rule.onNodeWithTag("member-trainee-colour-hint").assertTextEquals(hebrew(K.COLOUR_TRAINEE_HINT))
        assertEquals("צבע ביומן", hebrew(K.COLOUR_TRAINEE_ROW))
        assertEquals("הצבע נראה רק לך.", hebrew(K.COLOUR_TRAINEE_HINT))
        assertTrue(existsUnmerged("member-trainee-colour-dot"))
        assertFalse(exists("member-couple-colour"))
    }

    @Test fun traineeColourRowWithNoColourNamesTheDefaultAndHasNoDot() {
        show(role = ActingRole.trainer, member = withColours(MemberPageFixtures.json(), trainee = """{"key":null}"""))
        rule.onNodeWithTag("member-trainee-colour").performScrollTo()
        rule.onNodeWithTag("member-trainee-colour").assertTextContains(hebrew(K.COLOUR_TRAINEE_DEFAULT), substring = true)
        assertFalse(existsUnmerged("member-trainee-colour-dot"))
    }

    @Test fun traineeColourRowOpensTheWindowAndPickWrites() {
        fake.on("PUT", "/branches/b1/members/m1/my-colour", Answer.Reply(204, ""))
        show(role = ActingRole.trainer, member = withColours(MemberPageFixtures.json(), trainee = """{"key":null}"""))
        rule.onNodeWithTag("member-trainee-colour").performScrollTo().performClick()
        assertTrue(exists("colour-dialog"))
        assertTrue(exists("colour-default"))
        rule.onNodeWithTag("colour-green").performClick()
        rule.waitUntil(5_000) { fake.requestsTo("PUT", "/branches/b1/members/m1/my-colour").isNotEmpty() }
        assertEquals("""{"colour_key":"green"}""", fake.requestsTo("PUT", "/branches/b1/members/m1/my-colour").single().body)
        assertFalse(exists("colour-dialog"))
    }

    @Test fun noRowWithoutTraineeColour() {
        show(role = ActingRole.manager, member = MemberPageFixtures.json(partner = "m2" to "Gili"))
        assertFalse(exists("member-trainee-colour"))
        assertFalse(exists("member-couple-colour"))
    }

    @Test fun englishRow() {
        val vm = program(ActingRole.trainer, withColours(MemberPageFixtures.json(), trainee = """{"key":"green"}"""), emptyList())
        rule.setOmni(Lang.en) {
            MemberPageScreen(vm, onOpenAppointment = {}, onOpenMember = {}, onBook = {})
        }
        rule.waitUntil(5_000) { exists("member-trainee-colour") }
        rule.onNodeWithTag("member-trainee-colour").assertTextContains("Calendar colour", substring = true)
    }

    @Test fun coupleColourRowShowsInThePartnerSection() {
        show(
            role = ActingRole.trainer,
            member = withColours(MemberPageFixtures.json(partner = "m2" to "Gili"), trainee = """{"key":null}""", couple = """{"key":"petrol"}"""),
        )
        rule.onNodeWithTag("member-couple-colour").performScrollTo()
        rule.onNodeWithTag("member-couple-colour").assertTextContains(hebrew(K.COLOUR_COUPLE_ROW), substring = true)
        rule.onNodeWithTag("member-couple-colour").assertTextContains(hebrew(colourNameKey(Key.PETROL)), substring = true)
        rule.onNodeWithTag("member-couple-colour-hint").assertTextEquals(hebrew(K.COLOUR_TRAINEE_HINT))
        assertTrue(existsUnmerged("member-couple-colour-dot"))
        assertEquals("צבע הזוג ביומן", hebrew(K.COLOUR_COUPLE_ROW))
        // Inside the partner section: below the partner line, above the next section.
        assertTrue(y("member-partner") < y("member-couple-colour"))
        assertTrue(y("member-couple-colour") < y("section-upcoming"))
    }

    @Test fun noCoupleRowWithoutCoupleColour() {
        show(role = ActingRole.trainer, member = withColours(MemberPageFixtures.json(partner = "m2" to "Gili"), trainee = """{"key":null}"""))
        assertFalse(exists("member-couple-colour"))
        assertTrue(exists("member-trainee-colour"))
    }
}
