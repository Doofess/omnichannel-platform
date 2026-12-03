package dev.omni.pilot.onboarding

import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import dev.omni.pilot.api.model.Admission
import dev.omni.pilot.api.model.Gender
import dev.omni.pilot.api.model.DetailsKind
import dev.omni.pilot.api.model.Language
import dev.omni.pilot.api.model.Locked
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.api.model.MeBranch
import dev.omni.pilot.api.model.Missing
import dev.omni.pilot.api.model.MyDetails
import dev.omni.pilot.api.model.StaffRole
import dev.omni.pilot.branch.edit.EditFixtures
import dev.omni.pilot.branch.edit.EditHarness
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import dev.omni.pilot.testing.editableText
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.upload.MediaUploader
import dev.omni.pilot.upload.UploadBatch
import dev.omni.pilot.upload.storageClient
import dev.omni.pilot.ui.Feedback
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class DetailsFormScreenTest {
    @get:Rule val rule = createComposeRule()
    private val h = EditHarness()

    @Before fun clearNotes() = Feedback.clear()

    @After fun tearDown() = h.close()

    private fun exists(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()

    private fun me(kind: DetailsKind, locked: List<String> = emptyList(), he: String? = null, en: String? = null, gender: Gender? = null, birth: String? = null, missing: List<String> = emptyList()): Me {
        val staff = kind == DetailsKind.staff
        return Me(
            account_id = "a1", account_version = 3, language = Language.he, profile_completion_required = true,
            verified_phone_e164 = "+972501234567",
            branches = listOf(
                MeBranch(
                    branch_id = "b1", admission = if (staff) null else Admission("admitted"), member_id = if (staff) null else "m1",
                    staff_roles = if (staff) listOf(StaffRole.TRAINER) else emptyList(), staff_id = if (staff) "s1" else null,
                ),
            ),
            capabilities = emptyList(), passkey_enrollment_available = false, pin_set = false,
            details = MyDetails(kind, he, en, gender, birth, null, null, missing.map { Missing(it) }, locked.map { Locked(it) }),
        )
    }

    private fun show(me: Me): DetailsFormModel {
        val model = DetailsFormModel(
            h.fake.api, me, "b1", DetailsUploads(h.prep, UploadBatch(MediaUploader(h.fake.api, storageClient(), "b1"))),
            { true }, h.scope, { 0L },
        )
        rule.setOmni { DetailsFormScreen(model, onSignOut = {}) }
        return model
    }

    private fun starTag(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true)

    @Test fun `a member's form stars one of the two names, gender and birth date, and not the email`() {
        show(me(DetailsKind.member))
        starTag("details-name-first-he").assertStarred()
        starTag("details-name-last-he").assertStarred()
        starTag("details-name-first-en").assertStarred()
        starTag("details-name-last-en").assertStarred()
        starTag("details-gender").assertStarred()
        starTag("details-birth-date").assertStarred()
        starTag("details-email").assertNotStarred()
        // One of two: once the Hebrew name holds text, the English field loses its star.
        rule.onNodeWithTag("details-name-first-he").performTextInput("דנה")
        rule.waitForIdle()
        starTag("details-name-first-en").assertNotStarred()
        starTag("details-name-last-en").assertNotStarred()
        starTag("details-name-first-he").assertStarred()
        starTag("details-name-last-he").assertStarred()
    }

    @Test fun `a staff form stars both names, gender, birth date and email, and not the empty address`() {
        show(me(DetailsKind.staff, he = "דנה"))
        starTag("details-name-first-he").assertStarred()
        starTag("details-name-last-he").assertStarred()
        starTag("details-name-first-en").assertStarred()
        starTag("details-name-last-en").assertStarred()
        starTag("details-gender").assertStarred()
        starTag("details-birth-date").assertStarred()
        starTag("details-email").assertStarred()
        for (part in listOf("city", "street", "house", "country")) starTag("details-address-$part").assertNotStarred()
        starTag("details-certificates").assertNotStarred()
    }

    @Test fun `with photo in missing the photo label carries the star and no optional line shows under it`() {
        show(me(DetailsKind.staff, missing = listOf("photo")))
        starTag("details-photo").assertStarred()
        // Only the certificates' own "optional" line is left.
        assertEquals(1, rule.onAllNodesWithText(hebrew(K.DETAILS_OPTIONAL)).fetchSemanticsNodes().size)
    }

    @Test fun `a member's photo label has no star and keeps its optional line`() {
        show(me(DetailsKind.member))
        starTag("details-photo").assertNotStarred()
        assertEquals(1, rule.onAllNodesWithText(hebrew(K.DETAILS_OPTIONAL)).fetchSemanticsNodes().size)
        assertEquals(1, rule.onAllNodesWithText(hebrew(K.CARD_EDIT_PHOTO)).fetchSemanticsNodes().size)
    }

    @Test fun `a staff member whose photo is stored sees no star at the photo`() {
        show(me(DetailsKind.staff))
        starTag("details-photo").assertNotStarred()
        assertEquals(2, rule.onAllNodesWithText(hebrew(K.DETAILS_OPTIONAL)).fetchSemanticsNodes().size)
    }

    @Test fun `a locked name, gender and birth date carry no star`() {
        show(me(DetailsKind.member, locked = listOf("name_he", "gender", "birth_date"), he = "דנה", gender = Gender.female, birth = "1990-04-12"))
        starTag("details-name-first-he").assertNotStarred()
        starTag("details-name-last-he").assertNotStarred()
        starTag("details-gender").assertNotStarred()
        starTag("details-birth-date").assertNotStarred()
        starTag("details-name-first-en").assertNotStarred()
        starTag("details-name-last-en").assertNotStarred()
    }

    @Test fun `a member sees the photo, names, gender, birth date, email and save, and no staff fields`() {
        show(me(DetailsKind.member))
        for (tag in listOf("details-photo", "details-name-first-he", "details-name-last-he", "details-name-first-en", "details-name-last-en", "details-gender-male", "details-gender-female", "details-gender-other", "details-gender-prefer_not_to_say", "details-birth-date", "details-email", "details-save", "sign-out")) {
            assertTrue(tag, exists(tag))
        }
        assertEquals(false, exists("details-address"))
        assertEquals(false, exists("details-certificates"))
    }

    @Test fun `the member form shows the one-of-two name hint and the staff form does not`() {
        val hint = hebrew(K.NAMES_PARTS_HINT)
        show(me(DetailsKind.member))
        assertEquals(1, rule.onAllNodesWithText(hint).fetchSemanticsNodes().size)
    }

    @Test fun `the staff form does not show the one-of-two name hint`() {
        val hint = hebrew(K.NAMES_PARTS_HINT)
        show(me(DetailsKind.staff))
        assertEquals(0, rule.onAllNodesWithText(hint).fetchSemanticsNodes().size)
    }

    @Test fun `staff also see the home address and certificates`() {
        show(me(DetailsKind.staff))
        rule.onNodeWithTag("details-address-city").performScrollTo().assertIsEnabled()
        rule.onNodeWithTag("details-address-street").performScrollTo().assertIsEnabled()
        rule.onNodeWithTag("details-address-house").performScrollTo().assertIsEnabled()
        rule.onNodeWithTag("details-address-country").performScrollTo().assertIsNotEnabled()
        rule.onNodeWithTag("details-certificates").performScrollTo()
        assertTrue(exists("details-certificates"))
    }

    @Test fun `a certificate's title has room beside its thumbnail, with Remove in a row of its own`() {
        val model = show(me(DetailsKind.staff))
        model.certificatePicked(h.gallery(), pdf = false)
        EditFixtures.waitFor(what = "the certificate") { model.state.value.certificateDraft?.prepared != null }
        model.certificateTitle("כושר")
        model.addCertificate()
        rule.waitForIdle()
        rule.onNodeWithTag("details-certificate-title-0").performScrollTo()
        val remove = rule.onNodeWithTag("details-certificate-remove-0").performScrollTo().fetchSemanticsNode().boundsInRoot
        val title = rule.onNodeWithTag("details-certificate-title-0").fetchSemanticsNode().boundsInRoot
        assertTrue("the title is as wide as it is tall or wider: $title", title.width > title.height)
        assertTrue("Remove sits under the title: $title $remove", remove.top >= title.bottom)
    }

    @Test fun `a locked field's tag is not enabled and the others are`() {
        show(me(DetailsKind.member, locked = listOf("name_he", "gender", "birth_date"), he = "דנה", gender = Gender.female, birth = "1990-04-12"))
        rule.onNodeWithTag("details-name-first-he").assertIsNotEnabled()
        rule.onNodeWithTag("details-name-last-he").assertIsNotEnabled()
        rule.onNodeWithTag("details-gender-male").assertIsNotEnabled()
        rule.onNodeWithTag("details-gender-female").assertIsNotEnabled().assertIsSelected()
        rule.onNodeWithTag("details-birth-date").assertIsNotEnabled()
        // The English name was empty, so it is still open; the email is never locked.
        rule.onNodeWithTag("details-name-first-en").assertIsEnabled()
        rule.onNodeWithTag("details-name-last-en").assertIsEnabled()
        rule.onNodeWithTag("details-email").assertIsEnabled()
    }

    @Test fun `a locked birth date shows as DD slash MM slash YYYY`() {
        show(me(DetailsKind.member, locked = listOf("birth_date"), gender = Gender.female, birth = "1990-04-12"))
        assertEquals("12/04/1990", rule.onNodeWithTag("details-birth-date").editableText())
    }

    @Test fun `an empty birth date field shows the DD slash MM slash YYYY placeholder`() {
        show(me(DetailsKind.member))
        rule.onNodeWithTag("details-birth-date").performScrollTo().performClick()
        rule.waitForIdle()
        assertEquals(1, rule.onAllNodesWithText(hebrew(K.DETAILS_BIRTH_DATE_SAMPLE), useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    @Test fun `typing digits in the field shows slashes`() {
        val model = show(me(DetailsKind.member))
        rule.onNodeWithTag("details-birth-date").performScrollTo().performTextInput("12041990")
        rule.waitForIdle()
        assertEquals("12/04/1990", model.state.value.birthDate)
        assertEquals("12/04/1990", rule.onNodeWithTag("details-birth-date").editableText())
    }

    @Test fun `a first form has every field enabled`() {
        show(me(DetailsKind.member))
        for (tag in listOf("details-name-first-he", "details-name-last-he", "details-name-first-en", "details-name-last-en", "details-gender-male", "details-birth-date", "details-email")) rule.onNodeWithTag(tag).assertIsEnabled()
    }

    @Test fun `choosing a gender puts the copy in its form`() {
        val model = show(me(DetailsKind.member))
        val slash = hebrew(K.DETAILS_SUBTITLE)
        assertEquals(1, rule.onAllNodesWithText(slash).fetchSemanticsNodes().size)
        rule.onNodeWithTag("details-gender-male").performScrollTo().performClick()
        rule.waitForIdle()
        assertEquals("male", model.state.value.gender)
        val masculine = Strings.t(K.DETAILS_SUBTITLE, StringContext(Lang.he, Form.masculine))
        assertEquals(1, rule.onAllNodesWithText(masculine).fetchSemanticsNodes().size)
        rule.onNodeWithTag("details-gender-male").assertIsSelected()
    }

    @Test fun `save with nothing filled shows the required notes and sends nothing`() {
        show(me(DetailsKind.member))
        rule.onNodeWithTag("details-save").performScrollTo().performClick()
        // The notes come from the model's answer to the press, not from the click itself: wait for them.
        rule.waitUntil(5_000) { exists("details-gender-error") && exists("names-missing") }
        assertTrue(h.fake.requests.isEmpty())
    }

    @Test fun `after a save whose reread failed every field and the file controls are disabled and Save is enabled`() {
        val model = DetailsFormModel(
            h.fake.api, me(DetailsKind.staff), "b1", DetailsUploads(h.prep, UploadBatch(MediaUploader(h.fake.api, storageClient(), "b1"))),
            { false }, h.scope, { java.time.Instant.parse("2026-11-21T09:00:00Z").toEpochMilli() },
        )
        model.setName(dev.omni.pilot.ui.NamePart.FirstHe, "דנה"); model.setName(dev.omni.pilot.ui.NamePart.LastHe, "כהן"); model.setName(dev.omni.pilot.ui.NamePart.FirstEn, "Dana"); model.setName(dev.omni.pilot.ui.NamePart.LastEn, "Cohen"); model.setGender("female"); model.setBirthDate("12041990")
        model.setEmail("dana@example.com"); model.setAddress(dev.omni.pilot.ui.AddressDraft(3000, "Jerusalem", "Herzl", "12"))
        h.fake.on("PUT", "/me/details", dev.omni.pilot.testing.Answer.ok("""{"account_version":8,"details":{"kind":"staff","name_he":"דנה כהן","name_en":"Dana Cohen","gender":"female","birth_date":"1990-04-12","email":"dana@example.com","home_address":{"country":"IL","city_code":3000,"city_he":"x","city_en":null,"street":"Herzl","house_number":"12"},"missing":[],"locked":[]}}"""))
        rule.setOmni { DetailsFormScreen(model, onSignOut = {}) }
        kotlinx.coroutines.runBlocking { model.submit() }
        rule.waitForIdle()
        assertTrue(model.state.value.saved)
        for (tag in listOf("details-name-first-he", "details-name-last-he", "details-name-first-en", "details-name-last-en", "details-gender-male", "details-birth-date", "details-email", "details-address-city", "details-address-street", "details-address-house", "details-certificate-add")) {
            rule.onNodeWithTag(tag).performScrollTo().assertIsNotEnabled()
        }
        // The photo buttons carry no tag: found by their text.
        for (key in listOf(K.MEDIA_PICK, K.MEDIA_TAKE_PHOTO)) rule.onAllNodesWithText(hebrew(key))[0].performScrollTo().assertIsNotEnabled()
        rule.onNodeWithTag("details-save").performScrollTo().assertIsEnabled()
        // A frozen form takes no input, so its gender heading carries no star either.
        starTag("details-gender").assertNotStarred()
    }
}
