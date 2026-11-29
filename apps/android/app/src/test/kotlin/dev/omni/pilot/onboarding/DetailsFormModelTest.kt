package dev.omni.pilot.onboarding

import dev.omni.pilot.api.model.Admission
import dev.omni.pilot.api.model.Gender
import dev.omni.pilot.api.model.HomeAddress
import dev.omni.pilot.api.model.DetailsKind
import dev.omni.pilot.api.model.Language
import dev.omni.pilot.api.model.Locked
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.api.model.MeBranch
import dev.omni.pilot.api.model.Missing
import dev.omni.pilot.api.model.MyDetails
import dev.omni.pilot.api.model.StaffRole
import dev.omni.pilot.branch.BranchFixtures
import dev.omni.pilot.branch.edit.EditFixtures
import dev.omni.pilot.branch.edit.EditHarness
import dev.omni.pilot.branch.edit.PictureSlot
import dev.omni.pilot.members.MemberPageFixtures
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.LOCALITIES_JSON
import dev.omni.pilot.ui.AddressDraft
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.NamePart
import dev.omni.pilot.ui.NamePartsDraft
import dev.omni.pilot.ui.splitFullName
import dev.omni.pilot.upload.PhotoPurpose
import dev.omni.pilot.upload.UploadBatch
import dev.omni.pilot.upload.MediaUploader
import dev.omni.pilot.upload.storageClient
import java.time.Instant
import java.util.concurrent.CountDownLatch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The details form's model (D464, D465, D467): rules, the writes it sends, and the read-only fields of a reopened form. */
@RunWith(RobolectricTestRunner::class)
class DetailsFormModelTest {
    private val h = EditHarness()
    private var done = 0
    // What the gate's reread answers: true when it read the account, false when it failed.
    private var refreshed = true
    private val today = Instant.parse("2026-11-21T09:00:00Z").toEpochMilli()

    @Before fun clean() = Feedback.clear()

    @After fun tearDown() = h.close()

    private fun details(
        kind: DetailsKind = DetailsKind.member,
        he: String? = null,
        en: String? = null,
        gender: Gender? = null,
        birth: String? = null,
        email: String? = null,
        address: HomeAddress? = null,
        locked: List<String> = emptyList(),
        missing: List<String> = emptyList(),
    ) = splitFullName(he).let { h ->
        splitFullName(en).let { e ->
            MyDetails(kind, he, en, gender, birth, email, address, missing.map { Missing(it) }, locked.map { Locked(it) }, h.first, h.last, e.first, e.last)
        }
    }

    private fun me(d: MyDetails?, version: Int = 7, staff: Boolean = d?.kind == DetailsKind.staff) = Me(
        account_id = "a1",
        account_version = version,
        language = Language.he,
        profile_completion_required = true,
        verified_phone_e164 = "+972501234567",
        branches = listOf(
            MeBranch(
                branch_id = "b1",
                admission = if (staff) null else Admission("admitted"),
                member_id = if (staff) null else "m1",
                staff_roles = if (staff) listOf(StaffRole.TRAINER) else emptyList(),
                staff_id = if (staff) "s1" else null,
            ),
        ),
        capabilities = emptyList(),
        passkey_enrollment_available = false,
        pin_set = false,
        details = d,
    )

    private fun model(me: Me) = DetailsFormModel(
        h.fake.api, me, "b1", DetailsUploads(h.prep, UploadBatch(MediaUploader(h.fake.api, storageClient(), "b1"))),
        { done++; refreshed }, h.scope, { today },
    )

    private fun modelFrom(me: Me, draft: DetailsDraft) = DetailsFormModel(
        h.fake.api, me, "b1", DetailsUploads(h.prep, UploadBatch(MediaUploader(h.fake.api, storageClient(), "b1"))),
        { done++; refreshed }, h.scope, { today }, draft = draft,
    )

    private fun resultJson(d: MyDetails, version: Int = 8): String {
        fun s(v: String?) = v?.let { "\"$it\"" } ?: "null"
        return """{"account_version":$version,"details":{"kind":"${d.kind.name}","name_he":${s(d.name_he)},"name_en":${s(d.name_en)},""" +
            """"gender":${s(d.gender?.name)},"birth_date":${s(d.birth_date)},"email":${s(d.email)},"home_address":${addressJsonOf(d.home_address)},""" +
            """"missing":[],"locked":[${d.locked.joinToString(",") { "\"${it.value}\"" }}]}}"""
    }

    private fun addressJsonOf(a: HomeAddress?): String {
        if (a == null) return "null"
        fun q(v: String?) = v?.let { "\"$it\"" } ?: "null"
        return """{"country":${q(a.country)},"city_code":${a.city_code ?: "null"},"city_he":${q(a.city_he)},"city_en":${q(a.city_en)},"street":${q(a.street)},"house_number":${q(a.house_number)}}"""
    }

    private val jerusalem = HomeAddress("IL", 3000, "ירושלים", "Jerusalem", "הרצל", "12א")
    private val legacy = HomeAddress(null, null, null, null, "הרצל", null)
    private val herzl = AddressDraft(3000, "ירושלים", "הרצל", "12א")

    private fun putBody(i: Int = 0): JsonObject = Json.parseToJsonElement(h.fake.requestsTo("PUT", "/me/details")[i].body).jsonObject

    private fun fillMember(m: DetailsFormModel) {
        m.setName(NamePart.FirstHe, "דנה")
        m.setName(NamePart.LastHe, "כהן")
        m.setGender("female")
        m.setBirthDate("12041990")
    }

    private fun fillStaff(m: DetailsFormModel) {
        fillMember(m)
        m.setName(NamePart.FirstEn, "Dana")
        m.setName(NamePart.LastEn, "Cohen")
        m.setEmail("dana@example.com")
        m.setAddress(herzl)
    }

    @Test fun `prefills from me details`() {
        val m = model(me(details(he = "דנה לוי", en = "Dana Levi", gender = Gender.female, birth = "1990-04-12", email = "d@example.com")))
        val s = m.state.value
        assertEquals(NamePartsDraft("דנה", "לוי", "Dana", "Levi"), s.names)
        assertEquals("female", s.gender)
        assertEquals("12/04/1990", s.birthDate)
        assertEquals("d@example.com", s.email)
        assertFalse(s.staff)
    }

    @Test fun `member needs one name, gender, birth date, email optional`() = runBlocking {
        val m = model(me(details()))
        m.submit()
        assertEquals(setOf("names", "gender", "birth_date"), m.state.value.errors.keys)
        assertEquals(K.NAMES_ONE_REQUIRED, m.state.value.errors["names"])
        assertEquals(K.DETAILS_REQUIRED, m.state.value.errors["gender"])
        assertTrue(h.fake.requestsTo("PUT", "/me/details").isEmpty())
        // One name, gender and birth date are enough: no email, no home address.
        h.fake.on("PUT", "/me/details", Answer.ok(resultJson(details(he = "דנה כהן", gender = Gender.female, birth = "1990-04-12"))))
        fillMember(m)
        m.submit()
        assertTrue(m.state.value.errors.isEmpty())
        assertEquals(1, h.fake.requestsTo("PUT", "/me/details").size)
        assertEquals(1, done)
    }

    @Test fun `staff need all four parts, the address is optional`() = runBlocking {
        val m = model(me(details(kind = DetailsKind.staff)))
        m.submit()
        assertEquals(setOf("gender", "birth_date", "email"), m.state.value.errors.keys)
        assertEquals(
            mapOf(
                NamePart.FirstHe to K.NAMES_FIRST_MISSING, NamePart.LastHe to K.NAMES_LAST_MISSING,
                NamePart.FirstEn to K.NAMES_FIRST_MISSING, NamePart.LastEn to K.NAMES_LAST_MISSING,
            ),
            m.state.value.nameErrors,
        )
        assertTrue(h.fake.requestsTo("PUT", "/me/details").isEmpty())
    }

    @Test fun `a member with a first name alone is asked for the last name`() = runBlocking {
        val m = model(me(details()))
        m.setName(NamePart.FirstHe, "דנה")
        m.setGender("female")
        m.setBirthDate("12041990")
        m.submit()
        assertEquals(mapOf(NamePart.LastHe to K.NAMES_LAST_MISSING), m.state.value.nameErrors)
        assertFalse("a started language is not the no-language line", "names" in m.state.value.errors)
        assertTrue(h.fake.requestsTo("PUT", "/me/details").isEmpty())
        m.setName(NamePart.LastHe, "כהן")
        assertTrue("typing clears that part's line", m.state.value.nameErrors.isEmpty())
    }

    @Test fun `a prefilled one-word name asks for its last name on a first form`() = runBlocking {
        val m = model(me(details(he = "דנה", gender = Gender.female, birth = "1990-04-12")))
        assertEquals(NamePartsDraft("דנה", "", "", ""), m.state.value.names)
        m.submit()
        assertEquals(mapOf(NamePart.LastHe to K.NAMES_LAST_MISSING), m.state.value.nameErrors)
        assertTrue(h.fake.requestsTo("PUT", "/me/details").isEmpty())
    }

    @Test fun `a part typed in the wrong script shows the letters error under that part`() = runBlocking {
        val m = model(me(details()))
        fillMember(m)
        m.setName(NamePart.LastHe, "Cohen")
        m.submit()
        assertEquals(mapOf(NamePart.LastHe to K.NAMES_HE_LETTERS), m.state.value.nameErrors)
    }

    @Test fun `a part is cut to fifty characters`() {
        val m = model(me(details()))
        m.setName(NamePart.LastEn, "A".repeat(80))
        assertEquals(50, m.state.value.names.lastEn.length)
    }

    @Test fun `future birth date shows details birthDateInvalid`() = runBlocking {
        val m = model(me(details()))
        fillMember(m)
        m.setBirthDate("22112026")
        m.submit()
        assertEquals(K.DETAILS_BIRTH_DATE_INVALID, m.state.value.errors["birth_date"])
        assertTrue(h.fake.requestsTo("PUT", "/me/details").isEmpty())
        // Today in Asia/Jerusalem is accepted (the clock is 2026-11-21 11:00 there).
        h.fake.on("PUT", "/me/details", Answer.ok(resultJson(details(he = "דנה כהן", gender = Gender.female, birth = "2026-11-21"))))
        m.setBirthDate("21112026")
        m.submit()
        assertNull(m.state.value.errors["birth_date"])
        assertEquals(1, h.fake.requestsTo("PUT", "/me/details").size)
    }

    @Test fun `an incomplete or impossible birth date shows birthDateInvalid, an empty one required`() = runBlocking {
        val m = model(me(details()))
        fillMember(m)
        m.setBirthDate("1204")
        m.submit()
        assertEquals(K.DETAILS_BIRTH_DATE_INVALID, m.state.value.errors["birth_date"])
        m.setBirthDate("31021990")
        m.submit()
        assertEquals(K.DETAILS_BIRTH_DATE_INVALID, m.state.value.errors["birth_date"])
        m.setBirthDate("")
        m.submit()
        assertEquals(K.DETAILS_REQUIRED, m.state.value.errors["birth_date"])
        assertTrue(h.fake.requestsTo("PUT", "/me/details").isEmpty())
    }

    @Test fun `typed digits show as DD slash MM slash YYYY and go out as ISO`() = runBlocking {
        h.fake.on("PUT", "/me/details", Answer.ok(resultJson(details(he = "דנה כהן", gender = Gender.female, birth = "1990-04-12"))))
        val m = model(me(details()))
        fillMember(m)
        assertEquals("12/04/1990", m.state.value.birthDate)
        m.submit()
        assertEquals(JsonPrimitive("1990-04-12"), putBody()["birth_date"])
    }

    @Test fun `every key goes out, empty ones as explicit nulls`() = runBlocking {
        h.fake.on("PUT", "/me/details", Answer.ok(resultJson(details(he = "דנה כהן", gender = Gender.female, birth = "1990-04-12"))))
        val m = model(me(details(), version = 7))
        fillMember(m)
        m.submit()
        val b = putBody()
        assertEquals(JsonPrimitive("דנה"), b["first_name_he"])
        assertEquals(JsonPrimitive("כהן"), b["last_name_he"])
        assertEquals(JsonNull, b["first_name_en"])
        assertEquals(JsonNull, b["last_name_en"])
        assertFalse("the full names are never sent", "name_he" in b || "name_en" in b || "display_name" in b)
        assertEquals(JsonNull, b["email"])
        assertEquals(JsonNull, b["home_address"])
        assertEquals(JsonPrimitive("female"), b["gender"])
        assertEquals(JsonPrimitive("1990-04-12"), b["birth_date"])
        assertEquals(JsonPrimitive(7), b["expected_version"])
    }

    @Test fun `save sends PUT me details then the photo, then certificates`() = runBlocking {
        val d = details(kind = DetailsKind.staff)
        val m = model(me(d))
        fillStaff(m)
        m.photoPicked(h.gallery())
        EditFixtures.waitFor(what = "the crop") { m.state.value.cropping != null }
        m.cropApplied(null)
        EditFixtures.waitFor(what = "the photo") { !m.state.value.preparing }
        m.certificatePicked(h.gallery(), pdf = false)
        EditFixtures.waitFor(what = "the certificate") { m.state.value.certificateDraft?.prepared != null }
        m.certificateTitle("First aid")
        m.addCertificate()
        assertEquals(1, m.state.value.certificates.size)

        h.fake.on("PUT", "/me/details", Answer.ok(resultJson(details(kind = DetailsKind.staff, he = "דנה כהן", en = "Dana Cohen"))))
        h.fake.on("GET", "/branches/b1/me/card", EditFixtures.cardAnswer(EditFixtures.cardJson(version = 3)))
        h.fake.on("PATCH", "/branches/b1/staff/s1/card", EditFixtures.cardAnswer(EditFixtures.cardJson(version = 4)))
        val added = BranchFixtures.certificate("n1", "First aid", position = 1)
        h.fake.on("POST", "/branches/b1/staff/s1/card/certificates", Answer.Reply(201, """{"data":{"certificate":$added,"card":${EditFixtures.cardJson(version = 5, certificates = listOf(added))}},"request_id":"r"}"""))
        h.okPut(); h.okPut(); h.okPut()
        m.submit()

        val calls = h.fake.requests.map { "${it.method} ${it.path}" }
        assertEquals(
            listOf(
                "PUT /me/details", "GET /branches/b1/me/card", "POST /branches/b1/media-uploads", "PATCH /branches/b1/staff/s1/card",
                "POST /branches/b1/media-uploads", "POST /branches/b1/media-uploads", "POST /branches/b1/staff/s1/card/certificates",
            ),
            calls,
        )
        val patch = EditFixtures.body(h.fake.requestsTo("PATCH", "/branches/b1/staff/s1/card").single())
        assertEquals(JsonPrimitive(3), patch["expected_version"])
        assertNotNull(patch["photo_media_id"])
        assertEquals(JsonPrimitive("First aid"), EditFixtures.body(h.fake.requestsTo("POST", "/branches/b1/staff/s1/card/certificates").single())["title"])
        assertEquals(1, done)
        assertFalse(m.state.value.photoFailed)
        assertNull(Feedback.note.value)
    }

    private fun stubPhotoRoutes(put: Answer = Answer.ok(resultJson(details(kind = DetailsKind.staff, he = "דנה כהן", en = "Dana Cohen")))) {
        h.fake.on("PUT", "/me/details", put)
        h.fake.on("GET", "/branches/b1/me/card", EditFixtures.cardAnswer(EditFixtures.cardJson(version = 3)))
        h.fake.on("PATCH", "/branches/b1/staff/s1/card", EditFixtures.cardAnswer(EditFixtures.cardJson(version = 4)))
        h.okPut()
    }

    @Test fun `photo in missing and no pick shows details required at the photo and sends nothing`() = runBlocking {
        val m = model(me(details(kind = DetailsKind.staff, missing = listOf("photo"))))
        assertTrue(m.state.value.photoRequired)
        fillStaff(m)
        m.submit()
        assertEquals(mapOf("photo" to K.DETAILS_REQUIRED), m.state.value.errors)
        assertTrue(h.fake.requests.isEmpty())
    }

    @Test fun `photo in missing sends GET me card, the upload, PATCH card, then PUT me details, then certificates`() = runBlocking {
        val m = model(me(details(kind = DetailsKind.staff, missing = listOf("photo"))))
        fillStaff(m)
        pickPhoto(m)
        m.certificatePicked(h.gallery(), pdf = false)
        EditFixtures.waitFor(what = "the certificate") { m.state.value.certificateDraft?.prepared != null }
        m.certificateTitle("First aid")
        m.addCertificate()
        stubPhotoRoutes()
        val added = BranchFixtures.certificate("n1", "First aid", position = 1)
        h.fake.on("POST", "/branches/b1/staff/s1/card/certificates", Answer.Reply(201, """{"data":{"certificate":$added,"card":${EditFixtures.cardJson(version = 5, certificates = listOf(added))}},"request_id":"r"}"""))
        h.okPut(); h.okPut()
        m.submit()
        assertEquals(
            listOf(
                "GET /branches/b1/me/card", "POST /branches/b1/media-uploads", "PATCH /branches/b1/staff/s1/card", "PUT /me/details",
                "POST /branches/b1/media-uploads", "POST /branches/b1/media-uploads", "POST /branches/b1/staff/s1/card/certificates",
            ),
            h.fake.requests.map { "${it.method} ${it.path}" },
        )
        assertFalse(m.state.value.photoRequired)
        assertEquals(1, done)
    }

    @Test fun `a failed photo save shows its error and sends no PUT and no certificate`() = runBlocking {
        val m = model(me(details(kind = DetailsKind.staff, missing = listOf("photo"))))
        fillStaff(m)
        pickPhoto(m)
        m.certificatePicked(h.gallery(), pdf = false)
        EditFixtures.waitFor(what = "the certificate") { m.state.value.certificateDraft?.prepared != null }
        m.certificateTitle("First aid")
        m.addCertificate()
        stubPhotoRoutes()
        h.fake.on("PATCH", "/branches/b1/staff/s1/card", Answer.problem(400, "MEDIA_INVALID"))
        m.submit()
        assertEquals("MEDIA_INVALID", m.state.value.error)
        assertTrue(h.fake.requestsTo("PUT", "/me/details").isEmpty())
        assertTrue(h.fake.requestsTo("POST", "/branches/b1/staff/s1/card/certificates").isEmpty())
        assertTrue(m.state.value.photoRequired)
        assertFalse(m.state.value.busy)
        assertEquals(0, done)
    }

    @Test fun `after the photo saved and PUT failed, the retry sends one upload and one PATCH card in all and a second PUT`() = runBlocking {
        val m = model(me(details(kind = DetailsKind.staff, missing = listOf("photo"))))
        fillStaff(m)
        pickPhoto(m)
        stubPhotoRoutes(Answer.problem(500, "TEMPORARILY_UNAVAILABLE"))
        m.submit()
        assertEquals(1, h.fake.requestsTo("PUT", "/me/details").size)
        assertEquals("the photo is saved before the PUT", 1, h.fake.requestsTo("PATCH", "/branches/b1/staff/s1/card").size)
        assertFalse(m.state.value.photoRequired)
        h.fake.on("PUT", "/me/details", Answer.ok(resultJson(details(kind = DetailsKind.staff, he = "דנה כהן", en = "Dana Cohen"))))
        m.submit()
        assertEquals(2, h.fake.requestsTo("PUT", "/me/details").size)
        assertEquals(1, h.fake.requestsTo("PATCH", "/branches/b1/staff/s1/card").size)
        assertEquals(1, h.fake.requestsTo("POST", "/branches/b1/media-uploads").size)
        assertEquals(1, h.fake.requestsTo("GET", "/branches/b1/me/card").size)
        assertEquals(1, done)
    }

    @Test fun `DETAILS_INCOMPLETE with photo in me details missing marks the photo`() = runBlocking {
        val m = model(me(details(kind = DetailsKind.staff, missing = listOf("photo"))))
        fillStaff(m)
        pickPhoto(m)
        stubPhotoRoutes(Answer.problem(400, "DETAILS_INCOMPLETE"))
        m.submit()
        assertEquals(mapOf("photo" to K.DETAILS_REQUIRED), m.state.value.errors)
        assertNull(m.state.value.error)
        val calls = h.fake.requests.map { "${it.method} ${it.path}" }
        assertEquals(listOf("GET /branches/b1/me/card", "POST /branches/b1/media-uploads", "PATCH /branches/b1/staff/s1/card", "PUT /me/details"), calls)
    }

    // Several branches: the app's branch is b1; b2 and b3 are other branches of the same account.
    private fun branch(id: String, trainer: Boolean = false, member: Boolean = false, signedOut: Boolean? = null) = MeBranch(
        branch_id = id,
        admission = if (member) Admission("admitted") else null,
        member_id = if (member) "m-$id" else null,
        staff_roles = if (trainer) listOf(StaffRole.TRAINER) else emptyList(),
        staff_id = if (trainer) "s-$id" else null,
        signed_out = signedOut,
    )

    private fun photoModel(vararg branches: MeBranch): DetailsFormModel {
        val base = me(details(kind = DetailsKind.staff, missing = listOf("photo")))
        return model(base.copy(branches = branches.toList()))
    }

    /** Routes for the card, the reservation and the card save at [id]; the staff id there is `s-<id>`. */
    private fun stubPhotoRoutesAt(id: String) {
        h.fake.on("PUT", "/me/details", Answer.ok(resultJson(details(kind = DetailsKind.staff, he = "דנה כהן", en = "Dana Cohen"))))
        h.fake.on("GET", "/branches/$id/me/card", EditFixtures.cardAnswer(EditFixtures.cardJson(version = 3)))
        h.fake.on("PATCH", "/branches/$id/staff/s-$id/card", EditFixtures.cardAnswer(EditFixtures.cardJson(version = 4)))
        h.fake.on("POST", "/branches/$id/media-uploads") {
            val url = h.server.url("/storage/v1/object/upload/sign/media/$id?token=t")
            val small = h.server.url("/storage/v1/object/upload/sign/media/$id-small?token=t")
            Answer.ok("""{"media_id":"m-$id","upload_url":"$url","expires_at":"2026-11-04T10:15:00.000Z","small":{"media_id":"s-$id","upload_url":"$small","expires_at":"2026-11-04T10:15:00.000Z"}}""")
        }
        h.okPut()
    }

    @Test fun `a required staff photo of a member at the app's branch who is staff at another branch goes to that branch's card`() = runBlocking {
        val m = photoModel(branch("b1", member = true), branch("b2", trainer = true))
        fillStaff(m)
        pickPhoto(m)
        stubPhotoRoutesAt("b2")
        m.submit()
        assertEquals(
            listOf("GET /branches/b2/me/card", "POST /branches/b2/media-uploads", "PATCH /branches/b2/staff/s-b2/card", "PUT /me/details"),
            h.fake.requests.map { "${it.method} ${it.path}" },
        )
        assertNull(m.state.value.error)
        assertFalse(m.state.value.photoRequired)
        assertEquals(1, done)
    }

    @Test fun `staff at the app's branch and at another one saves the photo at the app's branch`() = runBlocking {
        val m = photoModel(branch("b2", trainer = true), branch("b1", trainer = true))
        fillStaff(m)
        pickPhoto(m)
        stubPhotoRoutesAt("b1")
        stubPhotoRoutesAt("b2")
        m.submit()
        assertEquals(
            listOf("GET /branches/b1/me/card", "POST /branches/b1/media-uploads", "PATCH /branches/b1/staff/s-b1/card", "PUT /me/details"),
            h.fake.requests.map { "${it.method} ${it.path}" },
        )
        assertNull(m.state.value.error)
    }

    @Test fun `a branch the person was signed out of is skipped`() = runBlocking {
        val m = photoModel(branch("b1", member = true), branch("b2", trainer = true, signedOut = true), branch("b3", trainer = true))
        fillStaff(m)
        pickPhoto(m)
        stubPhotoRoutesAt("b3")
        m.submit()
        assertEquals(1, h.fake.requestsTo("PATCH", "/branches/b3/staff/s-b3/card").size)
        assertTrue(h.fake.requests.none { it.path.startsWith("/branches/b2") })
        assertNull(m.state.value.error)
    }

    @Test fun `no branch with a staff role shows the error and sends no PUT`() = runBlocking {
        val m = photoModel(branch("b1", member = true), branch("b2", member = true))
        fillStaff(m)
        pickPhoto(m)
        stubPhotoRoutesAt("b2")
        m.submit()
        assertNotNull(m.state.value.error)
        assertTrue(h.fake.requestsTo("PUT", "/me/details").isEmpty())
        assertTrue(h.fake.requests.isEmpty())
        assertTrue(m.state.value.photoRequired)
        assertEquals(0, done)
    }

    @Test fun `a member photo goes to members me photo with the member version`() = runBlocking {
        val m = model(me(details()))
        fillMember(m)
        m.photoPicked(h.gallery())
        EditFixtures.waitFor(what = "the crop") { m.state.value.cropping != null }
        m.cropApplied(null)
        EditFixtures.waitFor(what = "the photo") { !m.state.value.preparing }
        h.fake.on("PUT", "/me/details", Answer.ok(resultJson(details(he = "דנה כהן", gender = Gender.female, birth = "1990-04-12"))))
        h.fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberPageFixtures.json(version = 6)))
        h.fake.on("PUT", "/branches/b1/members/me/photo", Answer.ok(MemberPageFixtures.json(version = 7)))
        h.okPut()
        m.submit()
        val body = EditFixtures.body(h.fake.requestsTo("PUT", "/branches/b1/members/me/photo").single())
        assertEquals(JsonPrimitive(6), body["expected_version"])
        assertNotNull(body["photo_media_id"])
        val reserve = h.fake.requestsTo("POST", "/branches/b1/media-uploads").single()
        assertTrue(reserve.body, reserve.body.contains("\"member_photo\""))
        assertEquals(1, done)
    }

    @Test fun `a photo failure after a saved PUT still finishes and shows details photoFailed`() = runBlocking {
        val m = model(me(details()))
        fillMember(m)
        m.photoPicked(h.gallery())
        EditFixtures.waitFor(what = "the crop") { m.state.value.cropping != null }
        m.cropApplied(null)
        EditFixtures.waitFor(what = "the photo") { !m.state.value.preparing }
        h.fake.on("PUT", "/me/details", Answer.ok(resultJson(details(he = "דנה כהן", gender = Gender.female, birth = "1990-04-12"))))
        h.fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberPageFixtures.json(version = 6)))
        h.fake.on("POST", "/branches/b1/media-uploads", Answer.problem(500, "TEMPORARILY_UNAVAILABLE"))
        m.submit()
        assertEquals(1, h.fake.requestsTo("PUT", "/me/details").size)
        assertEquals(1, done)
        assertTrue(m.state.value.photoFailed)
        assertNull(m.state.value.error)
        assertEquals(K.DETAILS_PHOTO_FAILED, Feedback.note.value?.key)
    }

    @Test fun `DETAILS_INCOMPLETE from the server maps to field errors`() = runBlocking {
        // The form's own check passes (a stale list on the server says otherwise), so the fields come from me.details.missing.
        h.fake.on("PUT", "/me/details", Answer.problem(400, "DETAILS_INCOMPLETE"))
        val m = model(me(details(missing = listOf("birth_date"))))
        fillMember(m)
        m.submit()
        assertEquals(mapOf("birth_date" to K.DETAILS_REQUIRED), m.state.value.errors)
        assertNull(m.state.value.error)
        assertEquals(0, done)
        assertFalse(m.state.value.busy)
    }

    @Test fun `form follows chosen gender`() {
        val m = model(me(details()))
        val he = StringContext(Lang.he, Form.slash)
        assertEquals(Form.slash, m.state.value.form)
        assertEquals("בדוק/י את הפרטים ומלא/י את מה שחסר.", Strings.t(K.DETAILS_SUBTITLE, he.copy(form = m.state.value.form)))
        m.setGender("male")
        assertEquals(Form.masculine, m.state.value.form)
        assertEquals("בדוק את הפרטים ומלא את מה שחסר.", Strings.t(K.DETAILS_SUBTITLE, he.copy(form = m.state.value.form)))
        m.setGender("female")
        assertEquals("בדקי את הפרטים ומלאי את מה שחסר.", Strings.t(K.DETAILS_SUBTITLE, he.copy(form = m.state.value.form)))
        m.setGender("other")
        assertEquals(Form.slash, m.state.value.form)
        m.setGender("prefer_not_to_say")
        assertEquals(Form.slash, m.state.value.form)
    }

    @Test fun `locked fields are read-only and sent back as received`() = runBlocking {
        // The held parts, one of them a two-word first name, come back exactly as the server has them, or it answers 403.
        val stored = details(he = "אנה מריה כהן", en = "Dana Levi", gender = Gender.female, birth = "1990-04-12", email = null, locked = listOf("name_he", "name_en", "gender", "birth_date"))
            .copy(first_name_he = "אנה מריה", last_name_he = "כהן")
        h.fake.on("PUT", "/me/details", Answer.ok(resultJson(stored.copy(email = "dana@example.com"))))
        val m = model(me(stored))
        assertEquals(setOf("name_he", "name_en", "gender", "birth_date"), m.state.value.locked)
        m.setName(NamePart.FirstHe, "אחר")
        m.setName(NamePart.LastHe, "אחר")
        m.setName(NamePart.FirstEn, "Other")
        m.setName(NamePart.LastEn, "Other")
        m.setGender("male")
        m.setBirthDate("01012000")
        val s = m.state.value
        assertEquals(NamePartsDraft("אנה מריה", "כהן", "Dana", "Levi"), s.names)
        assertEquals("female", s.gender)
        assertEquals("12/04/1990", s.birthDate)
        // Email is never locked.
        m.setEmail("dana@example.com")
        m.submit()
        val b = putBody()
        assertEquals(JsonPrimitive("אנה מריה"), b["first_name_he"])
        assertEquals(JsonPrimitive("כהן"), b["last_name_he"])
        assertEquals(JsonPrimitive("Dana"), b["first_name_en"])
        assertEquals(JsonPrimitive("Levi"), b["last_name_en"])
        assertEquals(JsonPrimitive("female"), b["gender"])
        assertEquals(JsonPrimitive("1990-04-12"), b["birth_date"])
        assertEquals(JsonPrimitive("dana@example.com"), b["email"])
        assertEquals(1, done)
    }

    @Test fun `a locked birth date is not validated against the clock and a locked gender follows the form`() = runBlocking {
        val stored = details(he = "דנה", gender = Gender.male, birth = "2030-01-01", locked = listOf("name_he", "gender", "birth_date"))
        h.fake.on("PUT", "/me/details", Answer.ok(resultJson(stored)))
        val m = model(me(stored))
        assertEquals(Form.masculine, m.state.value.form)
        m.submit()
        assertTrue(m.state.value.errors.isEmpty())
        assertEquals(JsonPrimitive("2030-01-01"), putBody()["birth_date"])
    }

    @Test fun `a first form locks nothing`() {
        val m = model(me(details(he = "דנה", gender = Gender.female, birth = "1990-04-12")))
        assertTrue(m.state.value.locked.isEmpty())
        m.setName(NamePart.LastHe, "כהן")
        m.setGender("male")
        m.setBirthDate("01011991")
        assertEquals(NamePartsDraft("דנה", "כהן", "", ""), m.state.value.names)
        assertEquals("male", m.state.value.gender)
        assertEquals("01/01/1991", m.state.value.birthDate)
        assertFalse(m.state.value.isLocked("name_he"))
    }

    @Test fun `VERSION_CONFLICT reads me again and sends the new version with the new locked list`() = runBlocking {
        val first = details()
        val locked = details(he = "דנה", gender = Gender.female, birth = "1990-04-12", locked = listOf("name_he", "gender", "birth_date"))
        var puts = 0
        h.fake.on("PUT", "/me/details") {
            puts++
            if (puts == 1) Answer.problem(409, "VERSION_CONFLICT", "\"current_version\":9") else Answer.ok(resultJson(locked, 10))
        }
        h.fake.on(
            "GET", "/me",
            Answer.ok(
                """{"account_id":"a1","account_version":9,"language":"he","profile_completion_required":true,"verified_phone_e164":"+972501234567",""" +
                    """"branches":[{"branch_id":"b1","admission":"admitted","member_id":"m1","staff_roles":[]}],"capabilities":[],"passkey_enrollment_available":false,"pin_set":false,""" +
                    """"details":{"kind":"member","name_he":"דנה","name_en":null,"gender":"female","birth_date":"1990-04-12","email":null,"home_address":null,"missing":[],"locked":["name_he","gender","birth_date"]}}""",
            ),
        )
        val m = model(me(first, version = 7))
        m.setName(NamePart.FirstHe, "אחרת")
        m.setName(NamePart.LastHe, "כהן")
        m.setGender("male")
        m.setBirthDate("01012000")
        m.submit()
        assertEquals(2, h.fake.requestsTo("PUT", "/me/details").size)
        assertEquals(JsonPrimitive(7), putBody(0)["expected_version"])
        assertEquals(JsonPrimitive(9), putBody(1)["expected_version"])
        assertEquals(JsonPrimitive("דנה"), putBody(1)["first_name_he"])
        assertEquals(JsonNull, putBody(1)["last_name_he"])
        assertEquals(JsonPrimitive("female"), putBody(1)["gender"])
        assertEquals(JsonPrimitive("1990-04-12"), putBody(1)["birth_date"])
        assertEquals(1, done)
    }

    private fun meJson(required: Boolean, details: String, version: Int = 9) =
        """{"account_id":"a1","account_version":$version,"language":"he","profile_completion_required":$required,"verified_phone_e164":"+972501234567",""" +
            """"branches":[{"branch_id":"b1","admission":"admitted","member_id":"m1","staff_roles":[]}],"capabilities":[],"passkey_enrollment_available":false,"pin_set":false,"details":$details}"""

    private val lockedDetailsJson =
        """{"kind":"member","name_he":"דנה","name_en":null,"gender":"female","birth_date":"1990-04-12","email":null,"home_address":null,"missing":[],"locked":["name_he","gender","birth_date"]}"""

    private fun pickPhoto(m: DetailsFormModel) {
        m.photoPicked(h.gallery())
        EditFixtures.waitFor(what = "the crop") { m.state.value.cropping != null }
        m.cropApplied(null)
        EditFixtures.waitFor(what = "the photo") { !m.state.value.preparing }
    }

    @Test fun `a staff photo is reserved as staff_photo`() = runBlocking {
        val m = model(me(details(kind = DetailsKind.staff)))
        fillStaff(m)
        pickPhoto(m)
        h.fake.on("PUT", "/me/details", Answer.ok(resultJson(details(kind = DetailsKind.staff, he = "דנה כהן", en = "Dana Cohen"))))
        h.fake.on("GET", "/branches/b1/me/card", EditFixtures.cardAnswer(EditFixtures.cardJson(version = 3)))
        h.fake.on("PATCH", "/branches/b1/staff/s1/card", EditFixtures.cardAnswer(EditFixtures.cardJson(version = 4)))
        h.okPut()
        m.submit()
        val reserve = h.fake.requestsTo("POST", "/branches/b1/media-uploads").single()
        assertTrue(reserve.body, reserve.body.contains("\"staff_photo\""))
        assertFalse(reserve.body, reserve.body.contains("member_photo"))
        assertFalse(m.state.value.photoFailed)
    }

    @Test fun `closing during a pick leaves nothing in media prep`() {
        val m = model(me(details()))
        val gate = CountDownLatch(1)
        h.gate = gate
        m.photoPicked(h.gallery())
        EditFixtures.waitFor(what = "the copy to start") { m.state.value.preparing }
        m.close()
        gate.countDown()
        EditFixtures.waitFor(what = "the pick to clean up") { h.leftovers().isEmpty() }
        Thread.sleep(200)
        assertTrue(h.leftovers().isEmpty())
        assertNull(m.state.value.cropping)
        assertTrue(m.state.value.photo is PictureSlot.Keep)
    }

    @Test fun `save while a photo is being prepared sends nothing until it is ready`() = runBlocking {
        val m = model(me(details()))
        fillMember(m)
        val gate = CountDownLatch(1)
        h.gate = gate
        m.photoPicked(h.gallery())
        EditFixtures.waitFor(what = "the copy to start") { m.state.value.preparing }
        m.submit()
        assertTrue(h.fake.requestsTo("PUT", "/me/details").isEmpty())
        gate.countDown()
        EditFixtures.waitFor(what = "the crop") { m.state.value.cropping != null }
        m.submit()
        assertTrue("the open crop screen also holds the save", h.fake.requestsTo("PUT", "/me/details").isEmpty())
        m.cropApplied(null)
        EditFixtures.waitFor(what = "the photo") { !m.state.value.preparing && m.state.value.photo is PictureSlot.New }
        h.fake.on("PUT", "/me/details", Answer.ok(resultJson(details(he = "דנה כהן", gender = Gender.female, birth = "1990-04-12"))))
        h.fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberPageFixtures.json(version = 6)))
        h.fake.on("PUT", "/branches/b1/members/me/photo", Answer.ok(MemberPageFixtures.json(version = 7)))
        h.okPut()
        m.submit()
        assertEquals(1, h.fake.requestsTo("PUT", "/me/details").size)
        assertEquals(1, h.fake.requestsTo("PUT", "/branches/b1/members/me/photo").size)
    }

    @Test fun `the crop request carries the staff purpose for staff and the member purpose for a member`() {
        val staff = model(me(details(kind = DetailsKind.staff)))
        staff.photoPicked(h.gallery())
        EditFixtures.waitFor(what = "the crop") { staff.state.value.cropping != null }
        assertEquals(PhotoPurpose.StaffPhoto, staff.state.value.cropping?.purpose)
        val member = model(me(details()))
        member.photoPicked(h.gallery())
        EditFixtures.waitFor(what = "the crop") { member.state.value.cropping != null }
        assertEquals(PhotoPurpose.MemberPhoto, member.state.value.cropping?.purpose)
    }

    @Test fun `after a saved form whose refresh failed, Save asks for the refresh again and sends no second PUT`() = runBlocking {
        val m = model(me(details()))
        fillMember(m)
        pickPhoto(m)
        h.fake.on("PUT", "/me/details", Answer.ok(resultJson(details(he = "דנה כהן", gender = Gender.female, birth = "1990-04-12"))))
        h.fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberPageFixtures.json(version = 6)))
        h.fake.on("PUT", "/branches/b1/members/me/photo", Answer.ok(MemberPageFixtures.json(version = 7)))
        h.okPut()
        refreshed = false
        m.submit()
        assertEquals(1, done)
        assertTrue(m.state.value.done)
        // The gate could not read the account: the person sees the failed-load text, as the retry screen shows it.
        assertEquals(K.COMMON_NETWORK_ERROR, m.state.value.error)
        assertFalse(m.state.value.busy)
        refreshed = true
        m.submit()
        assertEquals(2, done)
        assertNull(m.state.value.error)
        assertEquals(1, h.fake.requestsTo("PUT", "/me/details").size)
        assertEquals(1, h.fake.requestsTo("POST", "/branches/b1/media-uploads").size)
        assertEquals(1, h.fake.requestsTo("PUT", "/branches/b1/members/me/photo").size)
    }

    @Test fun `a FORBIDDEN save asks the gate to refresh and shows no error`() = runBlocking {
        h.fake.on("PUT", "/me/details", Answer.problem(403, "FORBIDDEN"))
        h.fake.on("GET", "/me", Answer.ok(meJson(required = false, details = lockedDetailsJson)))
        val m = model(me(details(), version = 7))
        fillMember(m)
        m.submit()
        assertEquals(1, done)
        assertNull(m.state.value.error)
        assertEquals(1, h.fake.requestsTo("PUT", "/me/details").size)
        assertFalse(m.state.value.busy)
    }

    @Test fun `a FORBIDDEN save while the fresh me still requires the form takes its locked fields and shows the error`() = runBlocking {
        h.fake.on("PUT", "/me/details", Answer.problem(403, "FORBIDDEN"))
        h.fake.on("GET", "/me", Answer.ok(meJson(required = true, details = lockedDetailsJson)))
        val m = model(me(details(), version = 7))
        fillMember(m)
        m.setName(NamePart.FirstHe, "אחרת")
        m.submit()
        assertEquals(0, done)
        assertEquals("FORBIDDEN", m.state.value.error)
        assertEquals(setOf("name_he", "gender", "birth_date"), m.state.value.locked)
        assertEquals(NamePartsDraft("דנה", "", "", ""), m.state.value.names)
        assertFalse(m.state.value.done)
    }

    @Test fun `a version conflict takes the fresh locked fields`() = runBlocking {
        h.fake.on("PUT", "/me/details", Answer.problem(409, "VERSION_CONFLICT", "\"current_version\":9"))
        h.fake.on("GET", "/me", Answer.ok(meJson(required = true, details = lockedDetailsJson)))
        val m = model(me(details(), version = 7))
        m.setName(NamePart.FirstHe, "אחרת")
        m.setName(NamePart.LastHe, "כהן")
        m.setGender("male")
        m.setBirthDate("01012000")
        m.submit()
        // The retry meets the conflict again: the form now holds the server's fields, read-only, and shows the error.
        assertEquals(2, h.fake.requestsTo("PUT", "/me/details").size)
        assertEquals(setOf("name_he", "gender", "birth_date"), m.state.value.locked)
        assertEquals(NamePartsDraft("דנה", "", "", ""), m.state.value.names)
        assertEquals("female", m.state.value.gender)
        assertEquals("12/04/1990", m.state.value.birthDate)
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        assertEquals(0, done)
    }

    @Test fun `a version conflict whose fresh me no longer requires the form asks the gate to refresh without a second PUT`() = runBlocking {
        h.fake.on("PUT", "/me/details", Answer.problem(409, "VERSION_CONFLICT", "\"current_version\":9"))
        h.fake.on("GET", "/me", Answer.ok(meJson(required = false, details = lockedDetailsJson)))
        val m = model(me(details(), version = 7))
        fillMember(m)
        m.submit()
        assertEquals(1, h.fake.requestsTo("PUT", "/me/details").size)
        assertEquals(1, done)
        assertNull(m.state.value.error)
    }

    // The home address (D507) ----------------------------------------------------------------------------------------

    private fun staffModel(stored: HomeAddress? = null): DetailsFormModel {
        val m = model(me(details(kind = DetailsKind.staff, address = stored)))
        fillMember(m)
        m.setName(NamePart.FirstEn, "Dana")
        m.setName(NamePart.LastEn, "Cohen")
        m.setEmail("dana@example.com")
        return m
    }

    private fun staffResult() = Answer.ok(resultJson(details(kind = DetailsKind.staff, he = "דנה כהן", en = "Dana Cohen", gender = Gender.female, birth = "1990-04-12", email = "dana@example.com")))

    @Test fun `an empty address sends home_address null`() = runBlocking {
        h.fake.on("PUT", "/me/details", staffResult())
        val m = staffModel()
        m.submit()
        assertTrue(m.state.value.errors.isEmpty())
        assertEquals(JsonNull, putBody()["home_address"])
    }

    @Test fun `a street alone gives the city error and sends nothing`() = runBlocking {
        val m = staffModel()
        m.setAddress(AddressDraft(null, "", "הרצל", ""))
        m.submit()
        assertEquals(mapOf("city_code" to K.DETAILS_REQUIRED), m.state.value.errors)
        assertTrue(h.fake.requestsTo("PUT", "/me/details").isEmpty())
    }

    @Test fun `a house number alone gives the city and street errors`() = runBlocking {
        val m = staffModel()
        m.setAddress(AddressDraft(null, "", "", "12"))
        m.submit()
        assertEquals(mapOf("city_code" to K.DETAILS_REQUIRED, "street" to K.DETAILS_REQUIRED), m.state.value.errors)
        assertTrue(h.fake.requestsTo("PUT", "/me/details").isEmpty())
    }

    @Test fun `editing the address takes its errors away`() = runBlocking {
        val m = staffModel()
        m.setAddress(AddressDraft(null, "", "הרצל", ""))
        m.submit()
        m.setAddress(AddressDraft(3000, "ירושלים", "הרצל", ""))
        assertTrue(m.state.value.errors.isEmpty())
    }

    @Test fun `a full address goes out as the object`() = runBlocking {
        h.fake.on("PUT", "/me/details", staffResult())
        val m = staffModel()
        m.setAddress(herzl)
        m.submit()
        assertEquals("""{"city_code":3000,"street":"הרצל","house_number":"12א"}""", putBody().getValue("home_address").toString())
    }

    @Test fun `a street shorter than two characters is an error under the street`() = runBlocking {
        val m = staffModel()
        m.setAddress(AddressDraft(3000, "ירושלים", "ה", ""))
        m.submit()
        assertEquals(mapOf("street" to K.DETAILS_REQUIRED), m.state.value.errors)
    }

    @Test fun `city text that was never picked gives an error`() = runBlocking {
        val m = staffModel()
        m.setAddress(AddressDraft(null, "ירוש", "", ""))
        m.submit()
        assertEquals(mapOf("city_code" to K.DETAILS_REQUIRED), m.state.value.errors)
        assertTrue(h.fake.requestsTo("PUT", "/me/details").isEmpty())
    }

    @Test fun `text that names exactly one city picks it on save`() = runBlocking {
        h.fake.on("GET", "/localities", Answer.ok(LOCALITIES_JSON))
        h.fake.on("PUT", "/me/details", staffResult())
        val m = staffModel()
        m.loadLocalities()
        assertEquals(3, m.state.value.localities?.size)
        m.setAddress(AddressDraft(null, "jerusalem", "הרצל", ""))
        m.submit()
        assertTrue(m.state.value.errors.isEmpty())
        assertEquals("""{"city_code":3000,"street":"הרצל"}""", putBody().getValue("home_address").toString())
    }

    @Test fun `text that names no city exactly is still an error with the list loaded`() = runBlocking {
        h.fake.on("GET", "/localities", Answer.ok(LOCALITIES_JSON))
        val m = staffModel()
        m.loadLocalities()
        m.setAddress(AddressDraft(null, "ירוש", "", ""))
        m.submit()
        assertEquals(mapOf("city_code" to K.DETAILS_REQUIRED), m.state.value.errors)
        assertTrue(h.fake.requestsTo("PUT", "/me/details").isEmpty())
    }

    @Test fun `a failed list load leaves the address clearable and shows the load error`() = runBlocking {
        h.fake.on("GET", "/localities", Answer.problem(500, "INTERNAL"))
        h.fake.on("PUT", "/me/details", staffResult())
        val m = staffModel(jerusalem)
        m.loadLocalities()
        assertNotNull(m.state.value.error)
        assertNull(m.state.value.localities)
        assertEquals(herzl, m.state.value.address)
        m.setAddress(AddressDraft.Empty)
        m.submit()
        assertEquals(JsonNull, putBody()["home_address"])
    }

    @Test fun `the list is read once per form and never for a member`() = runBlocking {
        h.fake.on("GET", "/localities", Answer.ok(LOCALITIES_JSON))
        val staff = staffModel()
        staff.loadLocalities()
        staff.loadLocalities()
        assertEquals(1, h.fake.requestsTo("GET", "/localities").size)
        model(me(details())).loadLocalities()
        assertEquals(1, h.fake.requestsTo("GET", "/localities").size)
    }

    @Test fun `a legacy address sent back unchanged saves`() = runBlocking {
        h.fake.on("PUT", "/me/details", staffResult())
        val m = staffModel(legacy)
        assertEquals(AddressDraft(null, "", "הרצל", ""), m.state.value.address)
        m.submit()
        assertTrue(m.state.value.errors.isEmpty())
        assertEquals("""{"street":"הרצל"}""", putBody().getValue("home_address").toString())
    }

    @Test fun `a legacy address that is changed needs its city`() = runBlocking {
        val m = staffModel(legacy)
        m.setAddress(AddressDraft(null, "", "דיזנגוף", ""))
        m.submit()
        assertEquals(mapOf("city_code" to K.DETAILS_REQUIRED), m.state.value.errors)
    }

    @Test fun `a stored address shows the city in the language of the account`() {
        assertEquals("ירושלים", model(me(details(kind = DetailsKind.staff, address = jerusalem))).state.value.address.cityText)
        val en = me(details(kind = DetailsKind.staff, address = jerusalem)).copy(language = Language.en)
        assertEquals("Jerusalem", model(en).state.value.address.cityText)
    }

    @Test fun `a DETAILS_INCOMPLETE answer marks the city and the street`() = runBlocking {
        // The stored address holds a house number alone and the form sends it back unchanged, so the form's own check lets it pass
        // (D507, decision 1). The server still refuses it, and its answer names no field: the form checks the address again
        // without the exemption and marks the two fields above the house number.
        h.fake.on("PUT", "/me/details", Answer.problem(400, "DETAILS_INCOMPLETE"))
        val m = staffModel(HomeAddress(null, null, null, null, null, "12"))
        m.submit()
        assertEquals(1, h.fake.requestsTo("PUT", "/me/details").size)
        assertEquals(mapOf("city_code" to K.DETAILS_REQUIRED, "street" to K.DETAILS_REQUIRED), m.state.value.errors)
        assertNull(m.state.value.error)
        assertFalse(m.state.value.busy)
    }

    @Test fun `the base ignores the language but not the address`() {
        val a = me(details(kind = DetailsKind.staff, address = jerusalem))
        assertEquals(detailsBase(a), detailsBase(a.copy(language = Language.en)))
        assertTrue(detailsBase(a) != detailsBase(me(details(kind = DetailsKind.staff, address = jerusalem.copy(street = "אחר")))))
    }

    @Test fun `the address draft survives the saver and the model that restores it`() {
        val first = staffModel()
        first.setAddress(herzl)
        val saved = with(DetailsDraft.Saver) { androidx.compose.runtime.saveable.SaverScope { true }.save(first.draft()) }
        val back = DetailsDraft.Saver.restore(saved!!)!!
        assertEquals(3000, back.cityCode)
        assertEquals("ירושלים", back.cityText)
        assertEquals("הרצל", back.street)
        assertEquals("12א", back.houseNumber)
        assertEquals(herzl, modelFrom(me(details(kind = DetailsKind.staff)), back).state.value.address)
    }

    // Process death (6d): the typed text comes back as the starting draft.
    @Test fun `a model recreated from a saved draft has the typed fields`() {
        val first = model(me(details(kind = DetailsKind.staff)))
        fillStaff(first)
        val draft = first.draft()
        val again = modelFrom(me(details(kind = DetailsKind.staff)), draft)
        val s = again.state.value
        assertEquals(NamePartsDraft("דנה", "כהן", "Dana", "Cohen"), s.names)
        assertEquals("female", s.gender)
        assertEquals("12/04/1990", s.birthDate)
        assertEquals("dana@example.com", s.email)
        assertEquals(herzl, s.address)
    }

    @Test fun `a locked field keeps the server value over the draft`() {
        val served = me(details(he = "דנה", gender = Gender.female, birth = "1990-04-12", locked = listOf("name_he", "gender", "birth_date")))
        val d = DetailsDraft(accountId = "a1", base = detailsBase(served), firstHe = "אחר", lastHe = "אחר", firstEn = "Other", lastEn = "Other", gender = "male", birthDate = "01/01/2000", email = "x@example.com")
        val m = modelFrom(served, d)
        val s = m.state.value
        assertEquals("the locked Hebrew language keeps the server's parts", NamePartsDraft("דנה", "", "Other", "Other"), s.names)
        assertEquals("female", s.gender)
        assertEquals("12/04/1990", s.birthDate)
        assertEquals("x@example.com", s.email)
    }

    // The saved draft outlives the process, and the next person to sign in on this phone must not get it.
    @Test fun `a draft saved for another account is ignored`() {
        val first = model(me(details(kind = DetailsKind.staff)))
        fillStaff(first)
        val draft = first.draft()
        assertEquals("a1", draft.accountId)
        val other = me(details(kind = DetailsKind.staff)).copy(account_id = "a2")
        val s = modelFrom(other, draft).state.value
        assertEquals(NamePartsDraft(), s.names)
        assertEquals(null, s.gender)
        assertEquals("", s.birthDate)
        assertEquals("", s.email)
        assertEquals(AddressDraft.Empty, s.address)
    }

    @Test fun `a draft whose details were changed elsewhere is ignored`() {
        val first = model(me(details(kind = DetailsKind.staff, email = "old@example.com")))
        fillStaff(first)
        val changed = me(details(kind = DetailsKind.staff, email = "new@example.com"))
        val s = modelFrom(changed, first.draft()).state.value
        assertEquals(NamePartsDraft(), s.names)
        assertEquals(null, s.gender)
        assertEquals("", s.birthDate)
        assertEquals("new@example.com", s.email)
        assertEquals(AddressDraft.Empty, s.address)
    }

    @Test fun `a draft of an older account version is ignored`() {
        val first = model(me(details(kind = DetailsKind.staff), version = 7))
        fillStaff(first)
        val s = modelFrom(me(details(kind = DetailsKind.staff), version = 8), first.draft()).state.value
        assertEquals(NamePartsDraft(), s.names)
        assertEquals("", s.email)
    }

    @Test fun `a draft of unchanged details is restored`() {
        val first = model(me(details(kind = DetailsKind.staff, email = "old@example.com")))
        fillStaff(first)
        val s = modelFrom(me(details(kind = DetailsKind.staff, email = "old@example.com")), first.draft()).state.value
        assertEquals(NamePartsDraft("דנה", "כהן", "Dana", "Cohen"), s.names)
        assertEquals("dana@example.com", s.email)
    }

    // The fingerprint is built from strings only, so a draft saved by a killed process still matches in the new one.
    @Test fun `the base is the same in every process`() {
        assertEquals(BASE_OF_FIXED_ME, detailsBase(me(details(kind = DetailsKind.staff, he = "דנה", en = "Dana", gender = Gender.female, birth = "1990-04-12", email = "d@example.com", address = jerusalem))))
    }

    @Test fun `a saved draft without a base is not restored`() {
        val d = DetailsDraft(accountId = "a1", base = 123, firstHe = "דנה")
        val saved = with(DetailsDraft.Saver) { androidx.compose.runtime.saveable.SaverScope { true }.save(d) } as Map<*, *>
        assertNull(DetailsDraft.Saver.restore(saved.filterKeys { it != "base" }))
        assertEquals(d, DetailsDraft.Saver.restore(saved))
    }

    @Test fun `a draft saved by the previous build is read`() {
        val old = mapOf("accountId" to "a1", "base" to 123, "nameHe" to "אנה כהן", "nameEn" to "Anna Cohen", "email" to "a@example.com")
        assertEquals(
            DetailsDraft(accountId = "a1", base = 123, firstHe = "אנה", lastHe = "כהן", firstEn = "Anna", lastEn = "Cohen", email = "a@example.com"),
            DetailsDraft.Saver.restore(old),
        )
    }

    @Test fun `the draft survives the saver`() {
        val d = DetailsDraft(accountId = "a1", base = 123, firstHe = "דנה", lastHe = "כהן", gender = null, birthDate = "12/04/1990", email = "d@example.com", cityCode = 3000, cityText = "ירושלים", street = "הרצל", houseNumber = "12א")
        val saved = with(DetailsDraft.Saver) { androidx.compose.runtime.saveable.SaverScope { true }.save(d) }
        assertEquals(d, DetailsDraft.Saver.restore(saved!!))
    }

    // What process death does to the saved value: it is written to a Parcel and read back by another class loader's rules.
    @Test fun `the saved draft comes back from a Parcel`() {
        val d = DetailsDraft(accountId = "a1", base = 123, firstHe = "דנה", lastHe = "כהן", firstEn = "Dana", lastEn = "Levi", gender = "female", birthDate = "12/04/1990", email = "d@example.com", cityCode = 3000, cityText = "ירושלים", street = "הרצל", houseNumber = "12א")
        val saved = with(DetailsDraft.Optional) { androidx.compose.runtime.saveable.SaverScope { true }.save(d) }
        val parcel = android.os.Parcel.obtain()
        try {
            parcel.writeValue(saved)
            parcel.setDataPosition(0)
            val back = parcel.readValue(DetailsDraft::class.java.classLoader)
            assertEquals(d, DetailsDraft.Optional.restore(back!!))
        } finally {
            parcel.recycle()
        }
    }

    // Saved but not reread (6e).
    @Test fun `saved stays true until a reread succeeds and the fields ignore edits meanwhile`() = runBlocking {
        val m = model(me(details(kind = DetailsKind.staff)))
        fillStaff(m)
        h.fake.on("PUT", "/me/details", Answer.ok(resultJson(details(kind = DetailsKind.staff, he = "דנה כהן", en = "Dana Cohen", gender = Gender.female, birth = "1990-04-12"))))
        refreshed = false
        m.submit()
        assertTrue(m.state.value.saved)
        m.setEmail("other@example.com")
        assertEquals("dana@example.com", m.state.value.email)
        refreshed = true
        m.submit()
        assertFalse(m.state.value.saved)
        assertEquals(1, h.fake.requestsTo("PUT", "/me/details").size)
    }

    private companion object {
        const val BASE_OF_FIXED_ME = 594510608
    }
}
