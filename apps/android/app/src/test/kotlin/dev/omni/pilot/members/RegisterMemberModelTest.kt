package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.ActivityBody
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.RegisterMemberBody
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.member.MemberFixtures.query
import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.NamePart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** The register window's model (plan 38, Task 4): two writes, then a read of the new member. */
class RegisterMemberModelTest {
    private val fake = FakeApi()
    private var keys = 0
    private val list = "/branches/b1/members"
    private val one = "/branches/b1/members/m1"
    private val activity = "/branches/b1/members/m1/activity"
    private val reason = "Activated at registration"

    @Before fun clean() = Feedback.clear()

    private fun row(active: Boolean, version: Int): String =
        MemberFixtures.member().replace(""""active":true""", """"active":$active""").replace(""""version":1}""", """"version":$version}""")

    private fun member(active: Boolean, version: Int): Member = OmniJson.json.decodeFromString(Member.serializer(), row(active, version))

    // 2026-06-15 12:00 in Asia/Jerusalem.
    private val today = java.time.ZonedDateTime.of(2026, 6, 15, 12, 0, 0, 0, dev.omni.pilot.calendar.JerusalemTime.ZONE).toInstant().toEpochMilli()

    private fun model(mayActivate: Boolean = true, role: ActingRole = ActingRole.manager) =
        RegisterMemberModel(
            fake.api, ActingContext(fake.api, "b1", role, MemberFixtures.meFor(role)), appScope(), mayActivate, { reason }, { "key-${keys++}" }, { today },
        )

    private fun RegisterMemberModel.fill(phone: String = "052-123 4567", client: String = "12345") {
        setName(NamePart.FirstEn, "  Dana ")
        setName(NamePart.LastEn, " Levi ")
        setPhone(phone)
        setClientNumber(client)
        next()
    }

    private suspend fun RegisterMemberModel.press() {
        confirm()
        awaitUntil { !state.value.busy }
    }

    private fun answered(active: Boolean = false, version: Int = 1) = Answer.ok(row(active, version))

    /** The register answer: the member row plus `restored` (D500). */
    private fun registered(active: Boolean = false, version: Int = 1, restored: Boolean = false) =
        Answer.ok(row(active, version).dropLast(1) + ""","restored":$restored}""")

    private fun body(path: String, i: Int = 0): JsonObject = Json.parseToJsonElement(fake.requestsTo("POST", path)[i].body).jsonObject
    private fun keyOf(path: String, i: Int) = fake.requestsTo("POST", path)[i].headers["idempotency-key"]

    @Test fun `next with an unreadable phone or a three-digit client number marks those fields, and a blank name is no error`() {
        val m = model()
        m.setName(NamePart.FirstEn, "   ")
        m.setPhone("12345")
        m.setClientNumber("123")
        m.next()
        val s = m.state.value
        assertTrue("names are optional", s.nameErrors.isEmpty())
        assertTrue(s.phoneError)
        assertEquals("CLIENT_NUMBER_INVALID", s.clientNumberError)
        assertFalse(s.confirming)
        m.confirm()
        assertEquals("nothing goes before the confirmation", 0, fake.requests.size)
    }

    @Test fun `sends the four parts and no full names`() = runBlocking {
        fake.on("POST", list, registered())
        fake.on("GET", one, answered())
        val m = model(mayActivate = false)
        m.setName(NamePart.FirstHe, " אנה מריה ")
        m.setName(NamePart.LastHe, "כהן")
        m.setName(NamePart.FirstEn, "Ana Maria")
        m.setName(NamePart.LastEn, "Cohen")
        m.setPhone("052-123 4567")
        m.setClientNumber("12345")
        m.next()
        assertTrue(m.state.value.confirming)
        m.press()
        val b = body(list)
        assertEquals("אנה מריה", b["first_name_he"]!!.jsonPrimitive.content)
        assertEquals("כהן", b["last_name_he"]!!.jsonPrimitive.content)
        assertEquals("Ana Maria", b["first_name_en"]!!.jsonPrimitive.content)
        assertEquals("Cohen", b["last_name_en"]!!.jsonPrimitive.content)
        assertFalse("name_he" in b)
        assertFalse("name_en" in b)
        assertFalse("display_name" in b)
    }

    @Test fun english_only_name_registers() = runBlocking {
        fake.on("POST", list, registered())
        fake.on("GET", one, answered())
        val m = model(mayActivate = false)
        m.setName(NamePart.FirstEn, "Dana")
        m.setName(NamePart.LastEn, "Levi")
        m.setPhone("052-123 4567")
        m.setClientNumber("12345")
        m.next()
        assertTrue(m.state.value.confirming)
        m.press()
        val b = body(list)
        assertEquals("Dana", b["first_name_en"]!!.jsonPrimitive.content)
        assertEquals("Levi", b["last_name_en"]!!.jsonPrimitive.content)
        assertFalse("a language with no text sends no part", "first_name_he" in b || "last_name_he" in b)
    }

    @Test fun `a first name alone shows the last-name error`() {
        val m = model()
        m.setName(NamePart.FirstHe, "דנה")
        m.setPhone("052-123 4567")
        m.setClientNumber("12345")
        m.next()
        assertEquals(K.NAMES_LAST_MISSING, m.state.value.nameErrors[NamePart.LastHe])
        assertNull(m.state.value.nameErrors[NamePart.FirstHe])
        assertFalse(m.state.value.confirming)
        m.setName(NamePart.LastHe, "לוי")
        assertNull("typing clears that part's error", m.state.value.nameErrors[NamePart.LastHe])
        m.next()
        assertTrue(m.state.value.confirming)
    }

    @Test fun `a last name alone shows the first-name error`() {
        val m = model()
        m.setName(NamePart.LastEn, "Levi")
        m.setPhone("052-123 4567")
        m.setClientNumber("12345")
        m.next()
        assertEquals(K.NAMES_FIRST_MISSING, m.state.value.nameErrors[NamePart.FirstEn])
        assertFalse(m.state.value.confirming)
    }

    @Test fun `a part is cut to fifty characters`() {
        val m = model()
        m.setName(NamePart.FirstEn, "A".repeat(60))
        assertEquals(50, m.state.value.names[NamePart.FirstEn].length)
    }

    @Test fun `no name at all still registers`() = runBlocking {
        fake.on("POST", list, registered())
        fake.on("GET", one, answered())
        val m = model(mayActivate = false)
        m.setPhone("052-123 4567")
        m.setClientNumber("12345")
        m.next()
        assertTrue(m.state.value.nameErrors.isEmpty())
        assertTrue(m.state.value.confirming)
        m.press()
        assertEquals("""{"phone_e164":"+972521234567","client_number":"12345"}""", fake.requestsTo("POST", list).single().body)
    }

    @Test fun `both names empty registers with phone and client number only`() = runBlocking {
        fake.on("POST", list, registered())
        fake.on("GET", one, answered())
        val m = model(mayActivate = false)
        m.setPhone("052-123 4567")
        m.setClientNumber("12345")
        m.next()
        assertTrue(m.state.value.confirming)
        m.press()
        assertEquals("""{"phone_e164":"+972521234567","client_number":"12345"}""", fake.requestsTo("POST", list).single().body)
    }

    @Test fun `a typed bad Latin name in the English field is refused`() {
        val m = model()
        m.setName(NamePart.FirstEn, "Dana דנה")
        m.setName(NamePart.LastEn, "Levi")
        m.setPhone("052-123 4567")
        m.setClientNumber("12345")
        m.next()
        assertEquals(K.NAMES_EN_LETTERS, m.state.value.nameErrors[NamePart.FirstEn])
        assertFalse(m.state.value.confirming)
    }

    @Test fun `more details go in the body, the birth date as ISO and the email trimmed`() = runBlocking {
        fake.on("POST", list, registered())
        fake.on("GET", one, answered())
        val m = model(mayActivate = false)
        m.fill()
        m.back()
        m.setGender("female")
        m.setBirthDate("15/06/2000")
        m.setEmail("  dana@example.com ")
        m.next()
        assertTrue(m.state.value.confirming)
        m.press()
        val b = body(list)
        assertEquals("female", b["gender"]!!.jsonPrimitive.content)
        assertEquals("2000-06-15", b["birth_date"]!!.jsonPrimitive.content)
        assertEquals("dana@example.com", b["email"]!!.jsonPrimitive.content)
        assertFalse("form_of_address" in b)
    }

    @Test fun `a bad birth date and a bad email are refused with their keys`() {
        val m = model()
        m.setPhone("052-123 4567")
        m.setClientNumber("12345")
        m.setBirthDate("15/06/2027")
        m.setEmail("not-an-email")
        m.next()
        assertEquals(K.DETAILS_BIRTH_DATE_INVALID, m.state.value.birthError)
        assertEquals(K.DETAILS_EMAIL_INVALID, m.state.value.emailError)
        assertFalse(m.state.value.confirming)
        m.setBirthDate("31/02/1990")
        m.setEmail("")
        m.next()
        assertEquals("a date that does not exist", K.DETAILS_BIRTH_DATE_INVALID, m.state.value.birthError)
        assertNull(m.state.value.emailError)
        m.setBirthDate("")
        m.next()
        assertTrue("blank details are fine", m.state.value.confirming)
    }

    @Test fun `pressing the chosen gender again clears it`() = runBlocking {
        fake.on("POST", list, registered())
        fake.on("GET", one, answered())
        val m = model(mayActivate = false)
        m.setGender("other")
        m.setGender("other")
        assertNull(m.state.value.gender)
        m.fill()
        m.press()
        assertFalse("gender" in body(list))
    }

    @Test fun latin_in_hebrew_field_errors() {
        val m = model()
        m.setName(NamePart.FirstHe, "Dana")
        m.setName(NamePart.LastHe, "לוי")
        m.setPhone("052-123 4567")
        m.setClientNumber("12345")
        m.next()
        assertEquals(K.NAMES_HE_LETTERS, m.state.value.nameErrors[NamePart.FirstHe])
        assertFalse(m.state.value.confirming)
        m.setName(NamePart.FirstHe, "דנה")
        assertNull("typing clears the line", m.state.value.nameErrors[NamePart.FirstHe])
    }

    @Test fun confirm_uses_viewer_language() {
        val m = model()
        m.setName(NamePart.FirstHe, "דנה")
        m.setName(NamePart.LastHe, "לוי")
        m.setName(NamePart.FirstEn, "Dana")
        m.setName(NamePart.LastEn, "Levi")
        assertEquals("דנה לוי", m.state.value.shownName(Lang.he))
        assertEquals("Dana Levi", m.state.value.shownName(Lang.en))
        m.setName(NamePart.FirstEn, "")
        m.setName(NamePart.LastEn, "")
        assertEquals("דנה לוי", m.state.value.shownName(Lang.en))
    }

    @Test fun `the client number keeps digits only, at most five`() {
        val m = model()
        m.setClientNumber("12a3-4 567")
        assertEquals("12345", m.state.value.clientNumber)
    }

    @Test fun `confirm sends the trimmed name, the E164 phone and the client number, and never a form of address`() = runBlocking {
        fake.on("POST", list, registered())
        fake.on("GET", one, answered())
        val m = model(mayActivate = false)
        m.fill()
        assertTrue(m.state.value.confirming)
        m.press()
        val sent = OmniJson.json.decodeFromString(RegisterMemberBody.serializer(), fake.requestsTo("POST", list).single().body)
        assertEquals(RegisterMemberBody(first_name_en = "Dana", last_name_en = "Levi", phone_e164 = "+972521234567", client_number = "12345"), sent)
        assertFalse("form_of_address" in body(list))
        assertEquals("manager", fake.requestsTo("POST", list).single().headers["x-acting-role"])
    }

    @Test fun `without activate now one write goes and the new member opens`() = runBlocking {
        fake.on("POST", list, registered())
        fake.on("GET", one, answered())
        val m = model()
        m.fill()
        m.press()
        assertEquals(1, fake.requestsTo("POST", list).size)
        assertTrue(fake.requestsTo("POST", activity).isEmpty())
        assertEquals(member(active = false, version = 1), m.open.value)
        assertEquals(K.FEEDBACK_MEMBER_REGISTERED, Feedback.message.value)
        assertFalse(m.closed.value)
    }

    @Test fun `activate now sends register, then activity with the answered version and the fixed reason`() = runBlocking {
        fake.on("POST", list, registered(active = false, version = 1))
        fake.on("POST", activity, answered(active = true, version = 2))
        fake.on("GET", one, answered(active = true, version = 2))
        val m = model()
        m.setActivateNow(true)
        m.fill()
        m.press()
        assertEquals(1, fake.requestsTo("POST", list).size)
        val sent = OmniJson.json.decodeFromString(ActivityBody.serializer(), fake.requestsTo("POST", activity).single().body)
        assertEquals(ActivityBody(active = true, expected_version = 1, reason = "Activated at registration"), sent)
        assertEquals(K.FEEDBACK_MEMBER_REGISTERED_ACTIVE, Feedback.message.value)
        assertEquals(member(active = true, version = 2), m.open.value)
    }

    @Test fun `a lost activation answer retries activation only, under the same key`() = runBlocking {
        fake.on("POST", list, registered())
        fake.on("POST", activity, Answer.NetworkFailure, answered(active = true, version = 2))
        fake.on("GET", one, answered(active = true, version = 2))
        val m = model()
        m.setActivateNow(true)
        m.fill()
        m.press()
        assertTrue(m.state.value.activationFailed)
        assertNotNull(m.state.value.registered)
        assertNull(m.open.value)
        m.retryActivation()
        awaitUntil { !m.state.value.busy }
        assertEquals("register is never sent twice", 1, fake.requestsTo("POST", list).size)
        assertEquals(2, fake.requestsTo("POST", activity).size)
        assertEquals(keyOf(activity, 0), keyOf(activity, 1))
        assertEquals(body(activity, 0), body(activity, 1))
        assertEquals(member(active = true, version = 2), m.open.value)
        assertFalse(m.state.value.activationFailed)
    }

    @Test fun `a refused activation shows activationFailed and keeps the member, and openRegistered opens it`() = runBlocking {
        fake.on("POST", list, registered())
        fake.on("POST", activity, Answer.problem(403, "FORBIDDEN"))
        val m = model()
        m.setActivateNow(true)
        m.fill()
        m.press()
        val s = m.state.value
        assertTrue(s.activationFailed)
        assertEquals(member(active = false, version = 1), s.registered)
        assertEquals("FORBIDDEN", s.error)
        assertNull(m.open.value)
        assertFalse(m.closed.value)
        m.openRegistered()
        assertEquals(member(active = false, version = 1), m.open.value)
        assertEquals("register still went once", 1, fake.requestsTo("POST", list).size)
    }

    @Test fun `a VERSION_CONFLICT on activation re-reads the member and the retry sends its new version under a new key`() = runBlocking {
        fake.on("POST", list, registered(active = false, version = 1))
        fake.on("POST", activity, Answer.problem(409, "VERSION_CONFLICT"), answered(active = true, version = 3))
        fake.on("GET", one, answered(active = false, version = 2), answered(active = true, version = 3))
        val m = model()
        m.setActivateNow(true)
        m.fill()
        m.press()
        assertTrue(m.state.value.activationFailed)
        assertEquals("the re-read member is kept", 2, m.state.value.registered?.version)
        m.retryActivation()
        awaitUntil { !m.state.value.busy }
        assertEquals(1, fake.requestsTo("POST", list).size)
        assertEquals(2, fake.requestsTo("POST", activity).size)
        assertEquals(1, body(activity, 0)["expected_version"].toString().toInt())
        assertEquals(2, body(activity, 1)["expected_version"].toString().toInt())
        assertNotEquals(keyOf(activity, 0), keyOf(activity, 1))
        assertEquals(K.FEEDBACK_MEMBER_REGISTERED_ACTIVE, Feedback.message.value)
        assertNotNull(m.open.value)
    }

    @Test fun `activate now cannot be turned on without the permission`() = runBlocking {
        fake.on("POST", list, registered())
        fake.on("GET", one, answered())
        val m = model(mayActivate = false, role = ActingRole.receptionist)
        m.setActivateNow(true)
        assertFalse(m.state.value.activateNow)
        m.fill()
        m.press()
        assertTrue(fake.requestsTo("POST", activity).isEmpty())
        assertEquals(K.FEEDBACK_MEMBER_REGISTERED, Feedback.message.value)
    }

    @Test fun `CLIENT_NUMBER_TAKEN and CLIENT_NUMBER_INVALID go back to the form and mark the client number`() = runBlocking {
        for ((status, code) in listOf(409 to "CLIENT_NUMBER_TAKEN", 400 to "CLIENT_NUMBER_INVALID")) {
            fake.on("POST", list, Answer.problem(status, code))
            val m = model()
            m.fill()
            m.press()
            val s = m.state.value
            assertFalse(code, s.confirming)
            assertEquals(code, s.clientNumberError)
            assertFalse(code, s.phoneError)
            assertNull(code, s.registered)
            m.setClientNumber("54321")
            assertNull("typing clears the mark", m.state.value.clientNumberError)
        }
    }

    @Test fun `PHONE_INVALID goes back to the form and marks the phone`() = runBlocking {
        fake.on("POST", list, Answer.problem(400, "PHONE_INVALID"))
        val m = model()
        m.fill()
        m.press()
        assertFalse(m.state.value.confirming)
        assertTrue(m.state.value.phoneError)
        assertNull(m.state.value.clientNumberError)
        m.setPhone("0521234568")
        assertFalse(m.state.value.phoneError)
    }

    @Test fun `PHONE_IS_STAFF keeps the form open with the phone and shows the error`() = runBlocking {
        fake.on("POST", list, Answer.problem(409, "PHONE_IS_STAFF"))
        val m = model()
        m.fill()
        val typed = m.state.value.phone
        m.press()
        val s = m.state.value
        assertFalse(s.confirming)
        assertEquals(typed, s.phone)
        assertEquals("PHONE_IS_STAFF", s.error)
        assertFalse(s.existing)
        assertFalse(s.phoneError)
        assertNull(s.registered)
    }

    @Test fun `PHONE_ALREADY_REGISTERED goes back with the error, and openExisting lists by the normalised phone and opens the hit`() = runBlocking {
        fake.on("POST", list, Answer.problem(409, "PHONE_ALREADY_REGISTERED"))
        fake.on("GET", list, page(listOf(row(active = true, version = 4))))
        val m = model()
        m.fill()
        m.press()
        val s = m.state.value
        assertFalse(s.confirming)
        assertTrue(s.existing)
        assertEquals("PHONE_ALREADY_REGISTERED", s.error)
        m.openExisting()
        val asked = fake.requestsTo("GET", list).single()
        assertEquals("+972521234567", query(asked.query)["phone_e164"])
        assertEquals(member(active = true, version = 4), m.open.value)
        assertFalse(m.state.value.existingNotFound)
    }

    @Test fun `openExisting with no hit shows existingNotFound`() = runBlocking {
        fake.on("POST", list, Answer.problem(409, "PHONE_ALREADY_REGISTERED"))
        fake.on("GET", list, page(emptyList()))
        val m = model()
        m.fill()
        m.press()
        m.openExisting()
        assertTrue(m.state.value.existingNotFound)
        assertNull(m.open.value)
        m.setPhone("0521234569")
        assertFalse("editing the phone clears the note", m.state.value.existingNotFound)
        assertFalse(m.state.value.existing)
    }

    @Test fun `a lost register answer resends the same body under the same key`() = runBlocking {
        fake.on("POST", list, Answer.NetworkFailure, registered())
        fake.on("GET", one, answered())
        val m = model()
        m.fill()
        m.press()
        assertTrue(m.state.value.confirming)
        assertEquals(K.COMMON_NETWORK_ERROR, m.state.value.error)
        assertNull(m.state.value.registered)
        m.press()
        assertEquals(2, fake.requestsTo("POST", list).size)
        assertEquals(body(list, 0), body(list, 1))
        assertEquals(keyOf(list, 0), keyOf(list, 1))
        assertNotNull(m.open.value)
    }

    @Test fun `when the new member cannot be read (a trainer), the window closes with the feedback and opens no page`() = runBlocking {
        fake.on("POST", list, registered())
        fake.on("GET", one, Answer.problem(404, "NOT_FOUND"))
        val m = model(mayActivate = false, role = ActingRole.trainer)
        m.fill()
        m.press()
        assertTrue(m.closed.value)
        assertNull(m.open.value)
        assertEquals(K.FEEDBACK_MEMBER_REGISTERED, Feedback.message.value)
    }

    @Test fun `a press while the new member is being read does nothing`() = runBlocking {
        fake.on("POST", list, registered())
        fake.on("GET", one, answered())
        val hold = fake.hold("GET", one)
        val m = model(mayActivate = false)
        m.fill()
        m.confirm()
        awaitUntil { hold.isReached }
        assertTrue(m.state.value.busy)
        m.confirm()
        m.retryActivation()
        hold.release()
        awaitUntil { !m.state.value.busy }
        assertEquals(1, fake.requestsTo("POST", list).size)
        assertTrue(fake.requestsTo("POST", activity).isEmpty())
        assertEquals(1, fake.requestsTo("GET", one).size)
        m.confirm()
        assertEquals("a finished window sends nothing more", 1, fake.requestsTo("POST", list).size)
    }

    @Test fun `an openExisting answer that arrives after the phone was edited opens nothing`() = runBlocking {
        fake.on("POST", list, Answer.problem(409, "PHONE_ALREADY_REGISTERED"))
        fake.on("GET", list, page(listOf(row(active = true, version = 4))))
        val hold = fake.hold("GET", list)
        val m = model()
        m.fill()
        m.press()
        val lookup = launch(Dispatchers.IO) { m.openExisting() }
        awaitUntil { hold.isReached }
        m.setPhone("0527654321")
        hold.release()
        lookup.join()
        assertNull(m.open.value)
        assertFalse(m.state.value.existingNotFound)
    }

    @Test fun `the feedback shows once the new member was read, not before`() = runBlocking {
        fake.on("POST", list, registered())
        fake.on("GET", one, answered())
        val hold = fake.hold("GET", one)
        val m = model(mayActivate = false)
        m.fill()
        m.confirm()
        awaitUntil { hold.isReached }
        assertNull(Feedback.message.value)
        hold.release()
        awaitUntil { !m.state.value.busy }
        assertEquals(K.FEEDBACK_MEMBER_REGISTERED, Feedback.message.value)
    }

    @Test fun `a registration answered restored true opens the card with the restored notice instead of the registered one`() = runBlocking {
        fake.on("POST", list, registered(version = 3, restored = true))
        fake.on("GET", one, answered(version = 3))
        val m = model(mayActivate = false)
        m.fill()
        m.press()
        awaitUntil { m.open.value != null }
        assertTrue(m.state.value.restored)
        assertEquals("m1", m.open.value!!.id)
        assertEquals(K.MEMBERS_RESTORED, Feedback.message.value)
    }

    @Test fun `a new card answered restored false keeps the registered notice`() = runBlocking {
        fake.on("POST", list, registered(restored = false))
        fake.on("GET", one, answered())
        val m = model(mayActivate = false)
        m.fill()
        m.press()
        awaitUntil { m.open.value != null }
        assertFalse(m.state.value.restored)
        assertEquals(K.FEEDBACK_MEMBER_REGISTERED, Feedback.message.value)
    }

    @Test fun `a restored card that is then activated says it was registered active`() = runBlocking {
        fake.on("POST", list, registered(version = 3, restored = true))
        fake.on("POST", activity, answered(active = true, version = 4))
        fake.on("GET", one, answered(active = true, version = 4))
        val m = model(mayActivate = true)
        m.fill()
        m.setActivateNow(true)
        m.press()
        awaitUntil { m.open.value != null }
        assertEquals(K.FEEDBACK_MEMBER_REGISTERED_ACTIVE, Feedback.message.value)
    }

    @Test fun `focusTick grows on a Continue that finds an error and again on a second one`() {
        val m = model()
        assertEquals(0, m.state.value.focusTick)
        m.setPhone("12345")
        m.next()
        assertEquals(1, m.state.value.focusTick)
        m.next()
        assertEquals(2, m.state.value.focusTick)
    }

    @Test fun `focusTick grows for a name part, the birth date and the email errors too`() {
        val m = model()
        m.setName(NamePart.FirstHe, "Dana")
        m.setPhone("0521234567")
        m.setClientNumber("12345")
        m.next()
        assertEquals(1, m.state.value.focusTick)
        m.setName(NamePart.FirstHe, "")
        m.setBirthDate("31/02/2000")
        m.next()
        assertEquals(2, m.state.value.focusTick)
        m.setBirthDate("")
        m.setEmail("not-an-email")
        m.next()
        assertEquals(3, m.state.value.focusTick)
    }

    @Test fun `focusTick stays on a clean Continue, on typing and on Back`() {
        val m = model()
        m.fill()
        assertTrue(m.state.value.confirming)
        assertEquals(0, m.state.value.focusTick)
        m.back()
        assertEquals(0, m.state.value.focusTick)
        m.setPhone("0521234568")
        m.setClientNumber("54321")
        m.setName(NamePart.FirstHe, "דנה")
        m.setEmail("a@b.co")
        assertEquals(0, m.state.value.focusTick)
    }

    @Test fun `focusTick grows when a refused registration returns to the form with CLIENT_NUMBER_TAKEN or PHONE_IS_STAFF`() = runBlocking {
        fake.on("POST", list, Answer.problem(409, "CLIENT_NUMBER_TAKEN"))
        val taken = model()
        taken.fill()
        assertEquals(0, taken.state.value.focusTick)
        taken.press()
        assertEquals(1, taken.state.value.focusTick)
        fake.on("POST", list, Answer.problem(409, "PHONE_IS_STAFF"))
        val staff = model()
        staff.fill()
        staff.press()
        assertEquals(1, staff.state.value.focusTick)
        assertEquals("PHONE_IS_STAFF", staff.state.value.error)
    }

    @Test fun `focusTick grows when the activation is refused after the registration went through`() = runBlocking {
        fake.on("POST", list, registered())
        fake.on("POST", activity, Answer.problem(403, "FORBIDDEN"))
        val m = model()
        m.setActivateNow(true)
        m.fill()
        assertEquals(0, m.state.value.focusTick)
        m.press()
        assertTrue(m.state.value.activationFailed)
        assertEquals("FORBIDDEN", m.state.value.error)
        assertEquals(1, m.state.value.focusTick)
    }

    @Test fun `focusTick grows again when the retry of the activation fails`() = runBlocking {
        fake.on("POST", list, registered())
        fake.on("POST", activity, Answer.problem(403, "FORBIDDEN"), Answer.problem(403, "FORBIDDEN"))
        val m = model()
        m.setActivateNow(true)
        m.fill()
        m.press()
        assertEquals(1, m.state.value.focusTick)
        m.retryActivation()
        awaitUntil { !m.state.value.busy }
        assertEquals(2, fake.requestsTo("POST", activity).size)
        assertTrue(m.state.value.activationFailed)
        assertEquals(2, m.state.value.focusTick)
    }

    @Test fun `focusTick grows for PHONE_INVALID, CLIENT_NUMBER_INVALID, PHONE_ALREADY_REGISTERED and another failure`() = runBlocking {
        for ((status, code) in listOf(400 to "PHONE_INVALID", 400 to "CLIENT_NUMBER_INVALID", 409 to "PHONE_ALREADY_REGISTERED", 500 to "INTERNAL")) {
            fake.on("POST", list, Answer.problem(status, code))
            val m = model()
            m.fill()
            m.press()
            assertEquals(code, 1, m.state.value.focusTick)
        }
    }
}
