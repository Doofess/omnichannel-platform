package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.staff.StaffFixtures
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.NamePart
import dev.omni.pilot.ui.NamePartsDraft
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** The names window's model (L16, Task 9): the member page's and the staff row's copy. */
class EditNamesModelTest {
    private val fake = FakeApi()
    private val path = "/branches/b1/members/m1/names"
    private var keys = 0
    private var reloads = 0
    private var current: Member? = MemberPageFixtures.member(version = 3, nameHe = "דנה כהן", nameEn = "Dana Cohen")

    @Before fun clean() = Feedback.clear()

    private fun saved(version: Int = 4) = Answer.ok(MemberPageFixtures.json(version = version, nameHe = "דנה כהן", nameEn = "Dana Cohen"))

    // 2026-06-15 12:00 in Asia/Jerusalem.
    private val today = java.time.ZonedDateTime.of(2026, 6, 15, 12, 0, 0, 0, dev.omni.pilot.calendar.JerusalemTime.ZONE).toInstant().toEpochMilli()

    private fun model(onConflict: suspend () -> Boolean = { reloads++; true }) = EditNamesModel(
        fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(),
        { current?.let { NamesSubject.Member(it) } }, onConflict, newKey = { "key-${keys++}" }, clock = { today },
    )

    private val details = "/branches/b1/members/m1/details"

    private fun detailsBody(i: Int = 0): JsonObject = Json.parseToJsonElement(fake.requestsTo("PATCH", details)[i].body).jsonObject

    private fun body(i: Int = 0): JsonObject = Json.parseToJsonElement(fake.requestsTo("PATCH", path)[i].body).jsonObject

    private fun key(i: Int) = fake.requestsTo("PATCH", path)[i].headers["idempotency-key"]

    @Test fun `prefills both fields`() {
        val m = model()
        assertEquals(NamePartsDraft("דנה", "כהן", "Dana", "Cohen"), m.state.value.names)
    }

    @Test fun `keeps an unchanged legacy name`() = runBlocking {
        current = MemberPageFixtures.member(version = 3, nameHe = "דנה Cohen", nameEn = null)
        fake.on("PATCH", path, saved())
        val m = model()
        m.setName(NamePart.FirstEn, "Dana")
        m.setName(NamePart.LastEn, "Cohen")
        assertTrue(m.confirm())
        assertEquals("דנה", body()["first_name_he"]!!.jsonPrimitive.content)
        assertEquals("Cohen", body()["last_name_he"]!!.jsonPrimitive.content)
        assertEquals("Dana", body()["first_name_en"]!!.jsonPrimitive.content)
        assertEquals("Cohen", body()["last_name_en"]!!.jsonPrimitive.content)
        assertFalse("the full names are never sent", "name_he" in body() || "name_en" in body())
        assertEquals("3", body()["expected_member_version"]!!.jsonPrimitive.content)
    }

    // A stored one-word name: the response carries the parts, first "דנה" and no last name, and no English name.
    private fun oneWordMember() {
        current = MemberPageFixtures.member(version = 3, nameHe = "דנה", firstHe = "דנה")
    }

    @Test fun `keeps a one-word name while untouched`() = runBlocking {
        oneWordMember()
        fake.on("PATCH", path, saved())
        val m = model()
        assertEquals(NamePartsDraft("דנה", "", "", ""), m.state.value.names)
        m.setName(NamePart.FirstEn, "Dana")
        m.setName(NamePart.LastEn, "Levi")
        assertTrue(m.confirm())
        assertTrue("no field error: " + m.state.value.nameErrors, m.state.value.nameErrors.isEmpty())
        assertEquals("דנה", body()["first_name_he"]!!.jsonPrimitive.content)
        assertEquals(JsonNull, body()["last_name_he"])
        assertEquals("Dana", body()["first_name_en"]!!.jsonPrimitive.content)
        assertEquals("Levi", body()["last_name_en"]!!.jsonPrimitive.content)
    }

    @Test fun `editing a one-word name needs its last name`() = runBlocking {
        oneWordMember()
        fake.on("PATCH", path, saved())
        val m = model()
        m.setName(NamePart.FirstHe, "דנית")
        assertFalse(m.confirm())
        assertEquals(K.NAMES_LAST_MISSING, m.state.value.nameErrors[NamePart.LastHe])
        assertEquals(setOf(NamePart.LastHe), m.state.value.nameErrors.keys)
        assertTrue(fake.requests.isEmpty())
    }

    @Test fun `a stored full name with no parts is split at its first space`() = runBlocking {
        current = MemberPageFixtures.member(version = 3, nameHe = "דנה בן דוד", nameEn = "Dana")
        fake.on("PATCH", path, saved())
        val m = model()
        assertEquals(NamePartsDraft("דנה", "בן דוד", "Dana", ""), m.state.value.names)
        m.setName(NamePart.LastEn, "Levi")
        assertTrue(m.confirm())
        assertEquals("דנה", body()["first_name_he"]!!.jsonPrimitive.content)
        assertEquals("בן דוד", body()["last_name_he"]!!.jsonPrimitive.content)
        assertEquals("Dana", body()["first_name_en"]!!.jsonPrimitive.content)
        assertEquals("Levi", body()["last_name_en"]!!.jsonPrimitive.content)
    }

    @Test fun `sends null for a cleared field`() = runBlocking {
        fake.on("PATCH", path, saved())
        val m = model()
        m.setName(NamePart.FirstEn, "")
        m.setName(NamePart.LastEn, "")
        assertTrue(m.confirm())
        assertEquals(JsonNull, body()["first_name_en"])
        assertEquals(JsonNull, body()["last_name_en"])
        assertEquals("דנה", body()["first_name_he"]!!.jsonPrimitive.content)
        assertEquals("כהן", body()["last_name_he"]!!.jsonPrimitive.content)
    }

    @Test fun `both fields empty sends nothing`() = runBlocking {
        fake.on("PATCH", path, saved())
        val m = model()
        for (p in NamePart.entries) m.setName(p, "")
        assertFalse(m.confirm())
        assertTrue(m.state.value.missing)
        assertTrue(fake.requestsTo("PATCH", path).isEmpty())
    }

    @Test fun `version conflict reloads`() = runBlocking {
        fake.on("PATCH", path, Answer.problem(409, "VERSION_CONFLICT"), saved(version = 7))
        val m = model { reloads++; current = MemberPageFixtures.member(version = 6, nameHe = "דנה כהן", nameEn = "Dana Cohen"); true }
        m.setName(NamePart.FirstEn, "Danny")
        assertFalse(m.confirm())
        assertEquals(1, reloads)
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        assertEquals("Danny", m.state.value.names.firstEn)
        assertTrue(m.confirm())
        assertEquals("6", body(1)["expected_member_version"]!!.jsonPrimitive.content)
        assertNotEquals(key(0), key(1))
    }

    @Test fun `name invalid shows error`() = runBlocking {
        fake.on("PATCH", path, Answer.problem(400, "NAME_INVALID"))
        val m = model()
        m.setName(NamePart.FirstEn, "Danny")
        assertFalse(m.confirm())
        assertEquals("NAME_INVALID", m.state.value.error)
        assertEquals("Danny", m.state.value.names.firstEn)
    }

    @Test fun `success shows the note`() = runBlocking {
        fake.on("PATCH", path, saved())
        val m = model()
        m.setName(NamePart.FirstEn, "Danny")
        assertTrue(m.confirm())
        assertEquals(K.FEEDBACK_NAMES, Feedback.message.value)
    }

    @Test fun `edit details dialog sends names then details with one expected_version chain`() = runBlocking {
        fake.on("PATCH", path, saved(version = 4))
        fake.on("PATCH", details, Answer.ok(MemberPageFixtures.json(version = 5, nameHe = "דנה", nameEn = "Danny", gender = "female", birthDate = "2000-06-15")))
        val m = model()
        m.setName(NamePart.FirstEn, "Danny")
        m.setGender("female")
        m.setBirthDate("15/06/2000")
        assertTrue(m.confirm())
        assertEquals("names first, with the page's version", "3", body()["expected_member_version"]!!.jsonPrimitive.content)
        assertEquals("details second, with the version the names call answered", "4", detailsBody()["expected_version"]!!.jsonPrimitive.content)
        assertEquals("female", detailsBody()["gender"]!!.jsonPrimitive.content)
        assertEquals("2000-06-15", detailsBody()["birth_date"]!!.jsonPrimitive.content)
        assertEquals("${key(0)}:details", fake.requestsTo("PATCH", details)[0].headers["idempotency-key"])
        assertFalse("no email in an edit of another person", "email" in detailsBody())
        assertFalse("no home address in an edit of another person", "home_address" in detailsBody())
    }

    @Test fun `only names changed sends no details call`() = runBlocking {
        fake.on("PATCH", path, saved())
        val m = model()
        m.setName(NamePart.FirstEn, "Danny")
        assertTrue(m.confirm())
        assertTrue(fake.requestsTo("PATCH", details).isEmpty())
    }

    @Test fun `only the details changed sends no names call, with the member's own version`() = runBlocking {
        fake.on("PATCH", details, Answer.ok(MemberPageFixtures.json(version = 4, gender = "male")))
        val m = model()
        m.setGender("male")
        assertTrue(m.confirm())
        assertTrue(fake.requestsTo("PATCH", path).isEmpty())
        assertEquals("3", detailsBody()["expected_version"]!!.jsonPrimitive.content)
    }

    @Test fun `nothing changed closes without a call`() = runBlocking {
        val m = model()
        assertTrue(m.confirm())
        assertTrue(fake.requests.isEmpty())
    }

    @Test fun `a member registered without a name can still get a gender`() = runBlocking {
        current = MemberPageFixtures.member(version = 3)
        fake.on("PATCH", details, Answer.ok(MemberPageFixtures.json(version = 4, gender = "other")))
        val m = model()
        m.setGender("other")
        assertTrue(m.confirm())
        assertTrue("names were not checked: they did not change", fake.requestsTo("PATCH", path).isEmpty())
        assertFalse(m.state.value.missing)
    }

    @Test fun `clearing the gender and the birth date sends explicit nulls`() = runBlocking {
        current = MemberPageFixtures.member(version = 3, nameHe = "דנה כהן", nameEn = "Dana Cohen", gender = "female", birthDate = "2000-06-15")
        fake.on("PATCH", details, Answer.ok(MemberPageFixtures.json(version = 4)))
        val m = model()
        assertEquals("female", m.state.value.gender)
        assertEquals("15/06/2000", m.state.value.birthDate)
        m.setGender("female")
        m.setBirthDate("")
        assertNull(m.state.value.gender)
        assertTrue(m.confirm())
        assertEquals(JsonNull, detailsBody()["gender"])
        assertEquals(JsonNull, detailsBody()["birth_date"])
    }

    @Test fun `a bad birth date is refused with its key and sends nothing`() = runBlocking {
        val m = model()
        m.setBirthDate("15/06/2027")
        assertFalse(m.confirm())
        assertEquals(K.DETAILS_BIRTH_DATE_INVALID, m.state.value.birthError)
        m.setBirthDate("15/06")
        assertFalse(m.confirm())
        assertEquals(K.DETAILS_BIRTH_DATE_INVALID, m.state.value.birthError)
        assertTrue(fake.requests.isEmpty())
    }

    @Test fun `a conflict on the details call reloads and keeps the input`() = runBlocking {
        fake.on("PATCH", details, Answer.problem(409, "VERSION_CONFLICT"))
        val m = model { reloads++; current = MemberPageFixtures.member(version = 6, nameHe = "דנה כהן", nameEn = "Dana Cohen"); true }
        m.setGender("male")
        assertFalse(m.confirm())
        assertEquals(1, reloads)
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        assertEquals("male", m.state.value.gender)
    }

    @Test fun `a staff row sends names then details to the staff endpoints`() = runBlocking {
        val np = "/branches/b1/staff/s1/names"
        val dp = "/branches/b1/staff/s1/details"
        fake.on("PATCH", np, Answer.ok(StaffFixtures.row("s1", 1, "Noa", listOf("trainer"), version = 3)))
        fake.on("PATCH", dp, Answer.ok(StaffFixtures.row("s1", 1, "Noa", listOf("trainer"), version = 4, gender = "female", birthDate = "1990-01-31")))
        val row = dev.omni.pilot.api.OmniJson.json.decodeFromString(
            dev.omni.pilot.api.model.StaffRow.serializer(), StaffFixtures.row("s1", 1, "Noa", listOf("trainer"), version = 2, nameHe = "נועה"),
        )
        val m = EditNamesModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(),
            { NamesSubject.Staff(row) }, { true }, newKey = { "key-${keys++}" }, clock = { today },
        )
        m.setName(NamePart.FirstEn, "Noa")
        m.setName(NamePart.LastEn, "Cohen")
        m.setGender("female")
        m.setBirthDate("31/01/1990")
        assertTrue(m.confirm())
        val d = Json.parseToJsonElement(fake.requestsTo("PATCH", dp)[0].body).jsonObject
        assertEquals("3", d["expected_version"]!!.jsonPrimitive.content)
        assertEquals("female", d["gender"]!!.jsonPrimitive.content)
        assertEquals("1990-01-31", d["birth_date"]!!.jsonPrimitive.content)
        assertEquals(setOf("gender", "birth_date", "expected_version"), d.keys)
    }

    @Test fun `a staff row sends expected_version`() = runBlocking {
        val sp = "/branches/b1/staff/s1/names"
        fake.on("PATCH", sp, Answer.ok(StaffFixtures.row("s1", 1, "Noa", listOf("trainer"), version = 3)))
        var done = 0
        val row = dev.omni.pilot.api.OmniJson.json.decodeFromString(
            dev.omni.pilot.api.model.StaffRow.serializer(), StaffFixtures.row("s1", 1, "Noa", listOf("trainer"), version = 2, nameHe = "נועה"),
        )
        val m = EditNamesModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(),
            { NamesSubject.Staff(row) }, { true }, onDone = { done++ }, newKey = { "key-${keys++}" },
        )
        m.setName(NamePart.FirstEn, "Noa")
        m.setName(NamePart.LastEn, "Cohen")
        assertTrue(m.confirm())
        val b = Json.parseToJsonElement(fake.requestsTo("PATCH", sp)[0].body).jsonObject
        assertEquals("2", b["expected_version"]!!.jsonPrimitive.content)
        assertEquals("Noa", b["first_name_en"]!!.jsonPrimitive.content)
        assertEquals("Cohen", b["last_name_en"]!!.jsonPrimitive.content)
        assertEquals(1, done)
    }

    // ---- the start date of a staff subject (S04, D510); today is 2026-06-15 ----

    private val sp = "/branches/b1/staff/s1/details"

    private fun staffRow(startedOn: String?, version: Int = 2) = dev.omni.pilot.api.OmniJson.json.decodeFromString(
        dev.omni.pilot.api.model.StaffRow.serializer(),
        StaffFixtures.row("s1", 1, "Noa", listOf("trainer"), version = version, nameHe = "נועה", nameEn = "Noa", startedOn = startedOn),
    )

    private fun staffModel(startedOn: String?): EditNamesModel {
        val row = staffRow(startedOn)
        fake.on("PATCH", sp, Answer.ok(StaffFixtures.row("s1", 1, "Noa", listOf("trainer"), version = 3)))
        return EditNamesModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(),
            { NamesSubject.Staff(row) }, { true }, newKey = { "key-${keys++}" }, clock = { today },
        )
    }

    private fun staffDetails(): JsonObject = Json.parseToJsonElement(fake.requestsTo("PATCH", sp)[0].body).jsonObject

    @Test fun `an untouched saved staff phone of an impossible length is not a change and does not block a gender change`() = runBlocking {
        val row = dev.omni.pilot.api.OmniJson.json.decodeFromString(
            dev.omni.pilot.api.model.StaffRow.serializer(),
            StaffFixtures.row("s1", 1, "Noa", listOf("trainer"), version = 2, nameHe = "נועה", nameEn = "Noa", phone = "+97250123"),
        )
        fake.on("PATCH", sp, Answer.ok(StaffFixtures.row("s1", 1, "Noa", listOf("trainer"), version = 3)))
        val m = EditNamesModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(),
            { NamesSubject.Staff(row) }, { true }, newKey = { "key-${keys++}" }, clock = { today }, phoneEdit = true,
        )
        assertEquals("050123", m.state.value.phone)
        assertFalse(m.isDirty())
        m.setGender("female")
        assertTrue(m.confirm())
        assertNull(m.state.value.phoneError)
        assertEquals(1, fake.requestsTo("PATCH", sp).size)
    }

    @Test fun `a staff subject starts from the stored start date and a member has none`() {
        assertEquals("15/01/2020", staffModel("2020-01-15").state.value.startedOn)
        assertEquals("", staffModel(null).state.value.startedOn)
        assertTrue(staffModel(null).isStaff)
        assertFalse(model().isStaff)
    }

    @Test fun `an untouched start date is not in the details write at all`() = runBlocking {
        val m = staffModel("2020-01-15")
        m.setGender("female")
        assertTrue(m.confirm())
        assertEquals(setOf("gender", "birth_date", "expected_version"), staffDetails().keys)
    }

    @Test fun `a changed start date is sent as the new date`() = runBlocking {
        val m = staffModel("2020-01-15")
        m.setStartedOn("02/03/2021")
        assertTrue(m.confirm())
        assertEquals("2021-03-02", staffDetails()["started_on"]!!.jsonPrimitive.content)
    }

    @Test fun `a staff member with no date saves another change while the field stays empty`() = runBlocking {
        val m = staffModel(null)
        m.setGender("female")
        assertTrue(m.confirm())
        assertEquals(1, fake.requestsTo("PATCH", sp).size)
        assertFalse("started_on" in staffDetails())
    }

    @Test fun `emptying a date that was set is refused and sends nothing`() = runBlocking {
        val m = staffModel("2020-01-15")
        m.setStartedOn("")
        assertFalse(m.confirm())
        assertEquals(K.STAFF_STARTED_ON_MISSING, m.state.value.startedError)
        assertEquals(0, fake.requestsTo("PATCH", sp).size)
    }

    @Test fun `a bad start date is refused and sends nothing, the edges are exact`() = runBlocking {
        for (typed in listOf("31/12/1979", "16/06/2027", "29/02/2025", "31/04/2026")) {
            val m = staffModel(null)
            m.setStartedOn(typed)
            assertFalse(typed, m.confirm())
            assertEquals(typed, K.STAFF_STARTED_ON_INVALID, m.state.value.startedError)
        }
        assertEquals(0, fake.requestsTo("PATCH", sp).size)
        for (typed in listOf("01/01/1980", "15/06/2027")) {
            val m = staffModel(null)
            m.setStartedOn(typed)
            assertTrue(typed, m.confirm())
        }
    }

    // A staff model whose first write answers VERSION_CONFLICT, and whose reload makes the subject carry [reloadedStartedOn].
    private fun conflictingStaffModel(openedWith: String?, reloadedStartedOn: String?): EditNamesModel {
        var row = staffRow(openedWith)
        fake.on(
            "PATCH", sp, Answer.problem(409, "VERSION_CONFLICT"),
            Answer.ok(StaffFixtures.row("s1", 1, "Noa", listOf("trainer"), version = 4)),
        )
        return EditNamesModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(),
            { NamesSubject.Staff(row) }, { row = staffRow(reloadedStartedOn, version = 3); true }, newKey = { "key-${keys++}" }, clock = { today },
        )
    }

    private fun staffDetails(i: Int): JsonObject = Json.parseToJsonElement(fake.requestsTo("PATCH", sp)[i].body).jsonObject

    @Test fun `after the row reloads with another start date, an untouched start date is not sent`() = runBlocking {
        val m = conflictingStaffModel("2015-06-07", "2016-01-01")
        m.setGender("female")
        assertFalse(m.confirm())
        assertTrue(m.confirm())
        assertEquals("3", staffDetails(1)["expected_version"]!!.jsonPrimitive.content)
        assertFalse(staffDetails(1).keys.toString(), "started_on" in staffDetails(1))
    }

    @Test fun `after the row reloads with a start date, an untouched empty field is not an error`() = runBlocking {
        val m = conflictingStaffModel(null, "2016-01-01")
        m.setGender("female")
        assertFalse(m.confirm())
        assertTrue(m.confirm())
        assertNull(m.state.value.startedError)
        assertFalse(staffDetails(1).keys.toString(), "started_on" in staffDetails(1))
    }

    @Test fun `a start date the manager changed is still sent after the row reloads`() = runBlocking {
        val m = conflictingStaffModel("2015-06-07", "2016-01-01")
        m.setStartedOn("02/01/2014")
        assertFalse(m.confirm())
        assertTrue(m.confirm())
        assertEquals("2014-01-02", staffDetails(1)["started_on"]!!.jsonPrimitive.content)
    }

    // The staff card's edit mode: another person's card carries the email and the home address (S06, D512).
    private fun contactRow(version: Int = 2) = dev.omni.pilot.api.OmniJson.json.decodeFromString(
        dev.omni.pilot.api.model.StaffRow.serializer(),
        StaffFixtures.row("s1", 1, "Noa", listOf("trainer"), version = version, nameHe = "נועה", nameEn = "Noa", email = "noa@example.test", address = dev.omni.pilot.testing.addressJson()),
    )

    private var refused = 0

    private fun contactModel(contact: Boolean = true, note: String? = K.STAFF_DETAILS_SAVED, vararg answers: Answer): EditNamesModel {
        val row = contactRow()
        fake.on("PATCH", sp, *(if (answers.isEmpty()) arrayOf(Answer.ok(StaffFixtures.row("s1", 1, "Noa", listOf("trainer"), version = 3))) else answers))
        fake.on("PATCH", "/branches/b1/staff/s1/names", Answer.ok(StaffFixtures.row("s1", 1, "Noa", listOf("trainer"), version = 3)))
        return EditNamesModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(),
            { NamesSubject.Staff(row) }, { true }, newKey = { "key-${keys++}" }, clock = { today },
            contact = contact, savedNote = note, onRefused = { refused++ },
        )
    }

    @Test fun `the form starts clean and an email or address change makes it dirty only on another person's card`() {
        val m = contactModel()
        assertFalse(m.isDirty())
        m.setEmail("other@example.test")
        assertTrue(m.isDirty())
        m.setEmail("noa@example.test")
        assertFalse(m.isDirty())
        m.setAddress(m.state.value.address.copy(street = "Elsewhere"))
        assertTrue(m.isDirty())
        val own = contactModel(contact = false)
        own.setEmail("other@example.test")
        assertFalse("the own card has no email input", own.isDirty())
    }

    @Test fun `an unchanged email and address are not in the details write, a changed email is`() = runBlocking {
        val m = contactModel()
        m.setGender("female")
        assertTrue(m.confirm())
        assertEquals(setOf("gender", "birth_date", "expected_version"), staffDetails().keys)
        val n = contactModel()
        n.setEmail("new@example.test")
        assertTrue(n.confirm())
        assertTrue(staffDetails(1).keys.contains("email"))
        assertFalse(staffDetails(1).keys.contains("home_address"))
    }

    @Test fun `a cleared address is sent as an explicit null`() = runBlocking {
        val m = contactModel()
        m.setAddress(dev.omni.pilot.ui.AddressDraft.Empty)
        assertTrue(m.confirm())
        assertEquals(JsonNull, staffDetails()["home_address"])
    }

    @Test fun `an emptied email and a bad email are refused and send nothing`() = runBlocking {
        val m = contactModel()
        m.setEmail("")
        assertFalse(m.confirm())
        assertEquals(K.DETAILS_REQUIRED, m.state.value.emailError)
        m.setEmail("nope")
        assertFalse(m.confirm())
        assertEquals(K.DETAILS_EMAIL_INVALID, m.state.value.emailError)
        assertEquals(0, fake.requestsTo("PATCH", sp).size)
    }

    @Test fun `a refusal runs onRefused and a version conflict does not, the saved note is the staff one`() = runBlocking {
        val m = contactModel(answers = arrayOf(Answer.problem(409, "VERSION_CONFLICT")))
        m.setGender("female")
        assertFalse(m.confirm())
        assertEquals(0, refused)
        val r = contactModel(answers = arrayOf(Answer.problem(422, "DETAILS_INCOMPLETE")))
        r.setGender("female")
        assertFalse(r.confirm())
        assertEquals(1, refused)
        val ok = contactModel()
        ok.setGender("female")
        assertTrue(ok.confirm())
        assertEquals(K.STAFF_DETAILS_SAVED, Feedback.message.value)
        assertEquals(1, refused)
    }

    @Test fun `the member subject has no phone and sends no recovery`() = runBlocking {
        fake.on("PATCH", path, saved())
        val m = model()
        m.setName(NamePart.FirstEn, "Dana K")
        assertTrue(m.confirm())
        assertEquals(1, fake.requestsTo("PATCH", path).size)
        assertEquals(0, fake.requestsTo("POST", "/branches/b1/recoveries").size)
        assertEquals("", m.state.value.phone)
        assertFalse(m.phoneEditable)
        assertFalse(m.state.value.askId)
    }

    // ---- the person read again while the form is open: untouched fields follow the stored values, typed ones stay ----

    private var live = contactRow()

    private fun liveRow(
        version: Int = 2, nameHe: String = "נועה", nameEn: String = "Noa", gender: String? = null, birthDate: String? = null,
        email: String = "noa@example.test", address: String = dev.omni.pilot.testing.addressJson(),
    ) = dev.omni.pilot.api.OmniJson.json.decodeFromString(
        dev.omni.pilot.api.model.StaffRow.serializer(),
        StaffFixtures.row("s1", 1, "Noa", listOf("trainer"), version = version, nameHe = nameHe, nameEn = nameEn, gender = gender, birthDate = birthDate, email = email, address = address),
    )

    /** Another person's card whose subject is [live]: the test changes [live] to say that the list read the person again. */
    private fun liveModel(): EditNamesModel {
        live = contactRow()
        fake.on("PATCH", sp, Answer.ok(StaffFixtures.row("s1", 1, "Noa", listOf("trainer"), version = 9)))
        fake.on("PATCH", "/branches/b1/staff/s1/names", Answer.ok(StaffFixtures.row("s1", 1, "Noa", listOf("trainer"), version = 8)))
        return EditNamesModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(),
            { NamesSubject.Staff(live) }, { true }, newKey = { "key-${keys++}" }, clock = { today }, contact = true,
        )
    }

    private val staffNames = "/branches/b1/staff/s1/names"

    @Test fun `a home address someone else changed is followed when nothing was typed, so the form is not dirty and a typed email goes alone`() = runBlocking {
        val m = liveModel()
        live = liveRow(version = 4, address = dev.omni.pilot.testing.addressJson(street = "ויצמן"))
        m.follow()
        assertFalse("nothing typed: nothing to save", m.isDirty())
        assertEquals("the input shows the new street", "ויצמן", m.state.value.address.street)
        m.setEmail("new@example.test")
        assertTrue(m.confirm())
        val d = staffDetails()
        assertEquals("new@example.test", d["email"]!!.jsonPrimitive.content)
        assertFalse("the old street is not sent back: " + d.keys, "home_address" in d)
        assertEquals("4", d["expected_version"]!!.jsonPrimitive.content)
    }

    @Test fun `an English name someone else changed is sent as the new one beside the Hebrew name the viewer typed`() = runBlocking {
        val m = liveModel()
        live = liveRow(version = 4, nameEn = "Noah")
        m.setName(NamePart.LastHe, "כהן")
        assertTrue(m.confirm())
        val b = Json.parseToJsonElement(fake.requestsTo("PATCH", staffNames)[0].body).jsonObject
        assertEquals("נועה", b["first_name_he"]!!.jsonPrimitive.content)
        assertEquals("כהן", b["last_name_he"]!!.jsonPrimitive.content)
        assertEquals("the English name is the stored one", "Noah", b["first_name_en"]!!.jsonPrimitive.content)
        assertEquals("4", b["expected_version"]!!.jsonPrimitive.content)
    }

    @Test fun `a gender someone else set is sent as it is stored beside the email the viewer typed`() = runBlocking {
        val m = liveModel()
        live = liveRow(version = 4, gender = "female")
        m.setEmail("new@example.test")
        assertTrue(m.confirm())
        assertEquals("female", staffDetails()["gender"]!!.jsonPrimitive.content)
    }

    @Test fun `a birth date someone else set is sent as it is stored beside the email the viewer typed`() = runBlocking {
        val m = liveModel()
        live = liveRow(version = 4, birthDate = "1990-01-31")
        m.setEmail("new@example.test")
        assertTrue(m.confirm())
        assertEquals("1990-01-31", staffDetails()["birth_date"]!!.jsonPrimitive.content)
    }

    @Test fun `a field the viewer typed keeps the typed text when the person is read again, and is sent`() = runBlocking {
        val m = liveModel()
        m.setEmail("mine@example.test")
        m.setName(NamePart.LastEn, "K")
        live = liveRow(version = 4, email = "other@example.test", nameEn = "Noah")
        m.follow()
        m.follow()
        assertEquals("mine@example.test", m.state.value.email)
        assertEquals("K", m.state.value.names.lastEn)
        assertTrue(m.confirm())
        assertEquals("mine@example.test", staffDetails()["email"]!!.jsonPrimitive.content)
        assertEquals("K", Json.parseToJsonElement(fake.requestsTo("PATCH", staffNames)[0].body).jsonObject["last_name_en"]!!.jsonPrimitive.content)
    }
}
