package dev.omni.pilot.staff

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.StaffRow
import dev.omni.pilot.api.model.StaffRowState
import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.staff.StaffFixtures.STAFF
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.NamePart
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import dev.omni.pilot.api.ClientToMove
import kotlinx.serialization.json.boolean
import org.junit.Assert.assertNull
import org.junit.Assert.assertNotNull

/** Port, case for case, of the desktop `staff.test.tsx` windows (plan 36, Task 8) at model level. */
class StaffWindowModelTest {
    private val fake = FakeApi()
    private var keys = 0
    private var stale = 0

    private fun r(id: String, roles: List<String>, version: Int = 1) = StaffRow(id, 12, "Avi Cohen", "+972501234567", StaffRowState.ACTIVE, roles, version)

    private val avi = r("s2", listOf("trainer", "receptionist"))
    private var list = listOf(avi)

    @Before fun clean() = Feedback.clear()

    private fun model(mode: StaffMode, role: ActingRole = ActingRole.manager, row: StaffRow? = avi, onStale: suspend () -> List<StaffRow> = { stale++; list }) =
        StaffWindowModel(fake.api, StaffFixtures.acting(fake, role), appScope(), mode, { row }, onStale, { "key-${keys++}" })

    private fun body(path: String, i: Int = 0): JsonObject = Json.parseToJsonElement(fake.requestsTo("POST", path)[i].body).jsonObject
    private fun keyOf(path: String, i: Int) = fake.requestsTo("POST", path)[i].headers["idempotency-key"]

    private suspend fun StaffWindowModel.press() {
        confirm()
        awaitUntil { !state.value.busy }
    }

    private fun StaffWindowModel.fillAdd(roles: List<String> = listOf("trainer")) {
        setName(NamePart.FirstEn, "  Noa ")
        setName(NamePart.LastEn, " Levi ")
        setStartedOn("15/01/2020")
        setPhone("050-123 4567")
        for (x in roles) toggle(x)
        next()
    }

    private val roles = "$STAFF/s2/roles"

    // ---- add ----

    @Test fun `add offers exactly the roles the acting role may grant`() {
        assertEquals(grantableRoles(ActingRole.manager).map { it.wire }, model(StaffMode.Add, row = null).shownRoles())
        assertEquals(listOf("vice_manager", "fitness_manager", "receptionist", "consultant", "trainer"), model(StaffMode.Add, ActingRole.vice_manager, null).shownRoles())
        assertTrue("manager only with the branch-manager grant", "manager" in model(StaffMode.Add, ActingRole.area_manager, null).shownRoles())
        assertFalse("manager" in model(StaffMode.Add, ActingRole.manager, null).shownRoles())
    }

    @Test fun `add refuses a bad phone and no role, with no missing-name error, and sends nothing`() = runBlocking {
        val m = model(StaffMode.Add, row = null)
        m.setName(NamePart.FirstEn, "   ")
        m.setPhone("12345")
        m.next()
        val s = m.state.value
        assertTrue(s.nameErrors.isEmpty())
        assertTrue(s.phoneError)
        assertTrue(s.rolesError)
        assertFalse(s.confirming)
        m.toggle("trainer")
        assertFalse("choosing a role clears its line", m.state.value.rolesError)
        m.confirm()
        assertEquals(0, fake.requests.size)
    }

    @Test fun `add sends the normalised phone after a confirmation, and announces`() = runBlocking {
        fake.on("POST", STAFF, Answer.ok(StaffFixtures.row("s5", 20, "Noa Levi", listOf("trainer", "consultant"))))
        val m = model(StaffMode.Add, row = null)
        m.fillAdd(listOf("trainer", "consultant"))
        assertTrue(m.state.value.confirming)
        m.press()
        awaitUntil { m.state.value.done != null }
        val b = body(STAFF)
        assertEquals("Noa", b["first_name_en"]!!.jsonPrimitive.content)
        assertEquals("Levi", b["last_name_en"]!!.jsonPrimitive.content)
        assertFalse("display_name" in b)
        assertEquals("+972501234567", b["phone_e164"]!!.jsonPrimitive.content)
        assertEquals(listOf("consultant", "trainer"), b["roles"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertFalse("nothing chosen sends no form field", "form_of_address" in b)
        assertEquals("manager", fake.requestsTo("POST", STAFF).single().headers["x-acting-role"])
        assertEquals(K.FEEDBACK_STAFF_ADDED, Feedback.message.value)
        assertEquals(1, stale)
    }

    @Test fun `add sends the four parts`() = runBlocking {
        fake.on("POST", STAFF, Answer.ok(StaffFixtures.row("s5", 20, "Noa Levi", listOf("trainer"))))
        val m = model(StaffMode.Add, row = null)
        m.setName(NamePart.FirstHe, "  נועה ")
        m.setName(NamePart.LastHe, "לוי ")
        m.setName(NamePart.FirstEn, "Noa")
        m.setName(NamePart.LastEn, "Levi")
        m.setPhone("050-123 4567")
        m.setStartedOn("15/01/2020")
        m.toggle("trainer")
        m.next()
        m.press()
        val b = body(STAFF)
        assertEquals("נועה", b["first_name_he"]!!.jsonPrimitive.content)
        assertEquals("לוי", b["last_name_he"]!!.jsonPrimitive.content)
        assertEquals("Noa", b["first_name_en"]!!.jsonPrimitive.content)
        assertEquals("Levi", b["last_name_en"]!!.jsonPrimitive.content)
        assertFalse("no full names go out", "name_he" in b || "name_en" in b || "display_name" in b)
    }

    @Test fun `nothing is sent before the confirmation step`() = runBlocking {
        val m = model(StaffMode.Add, row = null)
        m.setName(NamePart.FirstEn, "Noa")
        m.setName(NamePart.LastEn, "Levi")
        m.setPhone("0501234567")
        m.toggle("trainer")
        m.confirm()
        assertEquals(0, fake.requests.size)
    }

    @Test fun `the staff add form sends phone and roles only`() = runBlocking {
        fake.on("POST", STAFF, Answer.ok(StaffFixtures.row("s5", 20, "Noa Levi", listOf("trainer"))))
        val m = model(StaffMode.Add, row = null)
        m.setPhone("050-123 4567")
        m.setStartedOn("15/01/2020")
        m.toggle("trainer")
        m.next()
        assertTrue(m.state.value.confirming)
        m.press()
        assertEquals("""{"phone_e164":"+972501234567","roles":["trainer"],"started_on":"2020-01-15"}""", fake.requestsTo("POST", STAFF).single().body)
    }

    @Test fun `a typed bad name on the staff add form is refused`() = runBlocking {
        val m = model(StaffMode.Add, row = null)
        m.setName(NamePart.FirstEn, "Noa נועה")
        m.setName(NamePart.LastEn, "Levi")
        m.setPhone("050-123 4567")
        m.toggle("trainer")
        m.next()
        assertEquals(K.NAMES_EN_LETTERS, m.state.value.nameErrors[NamePart.FirstEn])
        assertFalse(m.state.value.confirming)
        assertEquals(0, fake.requests.size)
    }

    @Test fun `STAFF_PHONE_TAKEN returns to the form with its code`() = runBlocking {
        fake.on("POST", STAFF, Answer.problem(409, "STAFF_PHONE_TAKEN"))
        val m = model(StaffMode.Add, row = null)
        m.fillAdd()
        m.press()
        assertEquals("STAFF_PHONE_TAKEN", m.state.value.error)
        assertFalse(m.state.value.confirming)
        assertFalse(m.state.value.dead)
    }

    @Test fun `PHONE_IS_CLIENT goes back to the form`() = runBlocking {
        fake.on("POST", STAFF, Answer.problem(409, "PHONE_IS_CLIENT"))
        val m = model(StaffMode.Add, row = null)
        m.fillAdd()
        m.press()
        assertEquals("PHONE_IS_CLIENT", m.state.value.error)
        assertFalse(m.state.value.confirming)
        assertFalse(m.state.value.dead)
    }

    @Test fun `PHONE_INVALID from the server returns to the form too`() = runBlocking {
        fake.on("POST", STAFF, Answer.problem(400, "PHONE_INVALID"))
        val m = model(StaffMode.Add, row = null)
        m.fillAdd()
        m.press()
        assertEquals("PHONE_INVALID", m.state.value.error)
        assertFalse(m.state.value.confirming)
    }

    @Test fun `a dropped connection then Confirm again sends the same body under the same key, and one person results`() = runBlocking {
        fake.on("POST", STAFF, Answer.NetworkFailure, Answer.ok(StaffFixtures.row("s5", 20, "Noa Levi", listOf("trainer"))))
        val m = model(StaffMode.Add, row = null)
        m.fillAdd()
        m.press()
        assertEquals(K.COMMON_NETWORK_ERROR, m.state.value.error)
        assertTrue(m.state.value.confirming)
        m.press()
        assertEquals(2, fake.requestsTo("POST", STAFF).size)
        assertEquals(body(STAFF, 0), body(STAFF, 1))
        assertEquals(keyOf(STAFF, 0), keyOf(STAFF, 1))
        assertEquals(K.FEEDBACK_STAFF_ADDED, m.state.value.done)
    }

    @Test fun `ROLE_GRANT_FORBIDDEN on an add shows its text, turns Confirm off and reloads the list`() = runBlocking {
        fake.on("POST", STAFF, Answer.problem(403, "ROLE_GRANT_FORBIDDEN"))
        val m = model(StaffMode.Add, row = null)
        m.fillAdd()
        m.press()
        assertEquals("ROLE_GRANT_FORBIDDEN", m.state.value.error)
        assertTrue(m.state.value.dead)
        assertEquals(1, stale)
        m.press()
        assertEquals(1, fake.requestsTo("POST", STAFF).size)
        m.back()
        assertEquals("the error stays on the form", "ROLE_GRANT_FORBIDDEN", m.state.value.error)
    }

    // ---- change roles ----

    @Test fun `roles start from the held roles, Continue stays off with no change`() {
        val m = model(StaffMode.Roles)
        assertEquals(listOf("receptionist", "trainer"), m.state.value.selected)
        assertTrue(m.unchanged())
        m.setReason("why")
        m.next()
        assertFalse(m.state.value.confirming)
        m.toggle("consultant")
        assertFalse(m.unchanged())
    }

    @Test fun `a held role the actor cannot grant is a locked chip that does not switch`() {
        val boss = r("s2", listOf("manager", "trainer"))
        val m = model(StaffMode.Roles, ActingRole.vice_manager, boss)
        assertEquals(listOf("manager"), m.locked())
        assertTrue("manager" in m.shownRoles())
        m.toggle("manager")
        assertTrue("manager" in m.state.value.selected)
    }

    @Test fun `an area manager editing a person who holds manager sees it as a normal chip`() {
        val m = model(StaffMode.Roles, ActingRole.area_manager, r("s2", listOf("manager")))
        assertEquals(emptyList<String>(), m.locked())
        m.toggle("manager")
        assertFalse("manager" in m.state.value.selected)
    }

    @Test fun `a branch manager's chips never include manager`() {
        assertFalse("manager" in model(StaffMode.Roles, ActingRole.manager, avi).shownRoles())
    }

    @Test fun `roles need a reason, show added and removed, then send the diff with reason and version`() = runBlocking {
        fake.on("POST", roles, Answer.ok(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer", "consultant"), version = 2)))
        val m = model(StaffMode.Roles)
        m.toggle("consultant")
        m.toggle("receptionist")
        m.next()
        assertTrue(m.state.value.reasonError)
        assertFalse(m.state.value.confirming)
        m.setReason("  Moved to coaching ")
        assertFalse(m.state.value.reasonError)
        m.next()
        assertTrue(m.state.value.confirming)
        assertEquals(listOf("consultant") to listOf("receptionist"), m.diff())
        m.press()
        val b = body(roles)
        assertEquals(setOf("add", "remove", "reason", "expected_version"), b.keys)
        assertEquals(listOf("consultant"), b["add"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertEquals(listOf("receptionist"), b["remove"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertEquals("Moved to coaching", b["reason"]!!.jsonPrimitive.content)
        assertEquals("1", b["expected_version"]!!.jsonPrimitive.content)
        assertEquals(K.FEEDBACK_STAFF_ROLES_CHANGED, Feedback.message.value)
        assertEquals(1, stale)
    }

    @Test fun `VERSION_CONFLICT reloads, returns to the form with the winner roles, and the next Confirm uses the new version and key`() = runBlocking {
        fake.on("POST", roles, Answer.problem(409, "VERSION_CONFLICT"), Answer.ok(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer", "consultant"), version = 4)))
        val winner = r("s2", listOf("trainer", "fitness_manager"), version = 3)
        val m = model(StaffMode.Roles) { stale++; list = listOf(winner); list }
        m.toggle("consultant")
        m.setReason("r")
        m.next()
        m.press()
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        assertEquals(1, stale)
        assertFalse("back on the form", m.state.value.confirming)
        assertEquals(listOf("fitness_manager", "trainer"), m.state.value.selected)
        assertEquals(winner, m.state.value.row)
        m.toggle("consultant")
        m.next()
        m.press()
        assertEquals(2, fake.requestsTo("POST", roles).size)
        assertEquals("1", body(roles, 0)["expected_version"]!!.jsonPrimitive.content)
        assertEquals("3", body(roles, 1)["expected_version"]!!.jsonPrimitive.content)
        assertNotEquals(keyOf(roles, 0), keyOf(roles, 1))
    }

    @Test fun `VERSION_CONFLICT with the row gone is handled as NOT_FOUND`() = runBlocking {
        fake.on("POST", roles, Answer.problem(409, "VERSION_CONFLICT"))
        val m = model(StaffMode.Roles) { stale++; list = emptyList(); list }
        m.toggle("consultant")
        m.setReason("r")
        m.next()
        m.press()
        assertTrue(m.state.value.dead)
        assertEquals("NOT_FOUND", m.state.value.error)
        m.press()
        assertEquals(1, fake.requestsTo("POST", roles).size)
    }

    @Test fun `ROLE_GRANT_FORBIDDEN shows its text, turns Confirm off and reloads the list`() = runBlocking {
        fake.on("POST", roles, Answer.problem(403, "ROLE_GRANT_FORBIDDEN"))
        val m = model(StaffMode.Roles)
        m.toggle("consultant")
        m.setReason("r")
        m.next()
        m.press()
        assertEquals("ROLE_GRANT_FORBIDDEN", m.state.value.error)
        assertTrue(m.state.value.dead)
        assertEquals(1, stale)
        m.press()
        assertEquals(1, fake.requestsTo("POST", roles).size)
    }

    // ---- D500: a number that belongs to a client of the branch ----

    private val clientMoveAnswer = Answer.problem(
        409, "CLIENT_MOVE_CONFIRMATION_REQUIRED",
        """"client":{"member_id":"m7","name":"Dana Levi","workouts_left":4}""",
    )

    @Test fun `a staff create answered CLIENT_MOVE_CONFIRMATION_REQUIRED asks with the client, and Move to staff resends with move_client true`() = runBlocking {
        fake.on("POST", STAFF, clientMoveAnswer, Answer.ok(StaffFixtures.row("s5", 20, "Noa Levi", listOf("trainer"))))
        val m = model(StaffMode.Add, row = null)
        m.fillAdd()
        m.press()
        val ask = m.state.value.clientMove
        assertEquals(ClientToMove("m7", "Dana Levi", 4), ask)
        assertNull("the question is shown instead of an error line", m.state.value.error)
        assertFalse(m.state.value.dead)
        assertFalse("move_client" in body(STAFF, 0))
        assertEquals("nothing is resent before the button", 1, fake.requestsTo("POST", STAFF).size)
        m.confirmMove()
        awaitUntil { m.state.value.done != null }
        assertEquals(2, fake.requestsTo("POST", STAFF).size)
        assertTrue(body(STAFF, 1)["move_client"]!!.jsonPrimitive.boolean)
        assertEquals(body(STAFF, 0)["phone_e164"], body(STAFF, 1)["phone_e164"])
        assertNotEquals("a decided answer makes a new intent", keyOf(STAFF, 0), keyOf(STAFF, 1))
        assertNull(m.state.value.clientMove)
    }

    @Test fun `cancelling the move confirmation leaves the form as typed and sends nothing more`() = runBlocking {
        fake.on("POST", STAFF, clientMoveAnswer)
        val m = model(StaffMode.Add, row = null)
        m.fillAdd()
        m.press()
        m.cancelMove()
        val s = m.state.value
        assertNull(s.clientMove)
        assertFalse(s.confirming)
        assertEquals("Noa", s.names.firstEn.trim())
        assertEquals("Levi", s.names.lastEn.trim())
        assertEquals("050-123 4567", s.phone)
        assertEquals(listOf("trainer"), s.selected)
        assertNull(s.error)
        assertEquals(1, fake.requestsTo("POST", STAFF).size)
        // Going on again asks again: the earlier answer is not remembered as a yes.
        m.next()
        m.press()
        assertNotNull(m.state.value.clientMove)
        assertFalse("move_client" in body(STAFF, 1))
    }

    @Test fun `an edit after the confirmation was accepted drops the yes`() = runBlocking {
        fake.on("POST", STAFF, clientMoveAnswer, clientMoveAnswer)
        val m = model(StaffMode.Add, row = null)
        m.fillAdd()
        m.press()
        m.confirmMove()
        awaitUntil { !m.state.value.busy && fake.requestsTo("POST", STAFF).size == 2 }
        m.setPhone("050-123 4568")
        m.next()
        m.press()
        assertFalse("move_client" in body(STAFF, 2))
    }

    @Test fun `change roles answered CLIENT_MOVE_CONFIRMATION_REQUIRED asks the same question and resends with move_client`() = runBlocking {
        fake.on("POST", roles, clientMoveAnswer, Answer.ok(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer", "receptionist", "consultant"))))
        val m = model(StaffMode.Roles)
        m.toggle("consultant")
        m.setReason("r")
        m.next()
        m.press()
        assertEquals(4, m.state.value.clientMove?.workoutsLeft)
        m.confirmMove()
        awaitUntil { m.state.value.done != null }
        assertTrue(body(roles, 1)["move_client"]!!.jsonPrimitive.boolean)
    }

    @Test fun `a CLIENT_MOVE answer without the client shows the error text and no question`() = runBlocking {
        fake.on("POST", STAFF, Answer.problem(409, "CLIENT_MOVE_CONFIRMATION_REQUIRED"))
        val m = model(StaffMode.Add, row = null)
        m.fillAdd()
        m.press()
        assertNull(m.state.value.clientMove)
        assertEquals("CLIENT_MOVE_CONFIRMATION_REQUIRED", m.state.value.error)
    }

    @Test fun `a staff create answered CLIENT_LINKED_TO_PARTNER shows that error, opens no move question and goes back to the form`() = runBlocking {
        fake.on("POST", STAFF, Answer.problem(409, "CLIENT_LINKED_TO_PARTNER"))
        val m = model(StaffMode.Add, row = null)
        m.fillAdd()
        m.press()
        assertNull(m.state.value.clientMove)
        assertEquals("CLIENT_LINKED_TO_PARTNER", m.state.value.error)
        assertEquals(1, fake.requestsTo("POST", STAFF).size)
        // the refusal is about the number, so Confirm again could only repeat it: back to the form, like PHONE_IS_CLIENT
        assertFalse(m.state.value.confirming)
        assertFalse(m.state.value.dead)
    }

    // ---- the start date in the chain (S04, D510) ----

    // 2026-11-25 12:00 in Asia/Jerusalem.
    private val today = java.time.ZonedDateTime.of(2026, 11, 25, 12, 0, 0, 0, dev.omni.pilot.calendar.JerusalemTime.ZONE).toInstant().toEpochMilli()

    private fun dated() = StaffWindowModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager), appScope(), StaffMode.Add, { null }, { stale++; list }, { "key-${keys++}" }, clock = { today })

    private fun StaffWindowModel.fillWithDate(typed: String) {
        setName(NamePart.FirstEn, "Noa")
        setName(NamePart.LastEn, "Levi")
        setPhone("050-123 4567")
        toggle("trainer")
        setStartedOn(typed)
        next()
    }

    @Test fun `add refuses an empty start date and sends nothing`() = runBlocking {
        val m = dated()
        m.fillWithDate("")
        assertEquals(K.STAFF_STARTED_ON_MISSING, m.state.value.startedOnError)
        assertFalse(m.state.value.confirming)
        m.confirm()
        assertEquals(0, fake.requests.size)
    }

    @Test fun `add refuses an impossible or out of range start date and sends nothing`() = runBlocking {
        for (typed in listOf("31/12/1979", "26/11/2027", "29/02/2025", "31/04/2026", "15/01/20")) {
            val m = dated()
            m.fillWithDate(typed)
            assertEquals(typed, K.STAFF_STARTED_ON_INVALID, m.state.value.startedOnError)
            assertFalse(typed, m.state.value.confirming)
            m.confirm()
        }
        assertEquals(0, fake.requests.size)
    }

    @Test fun `add accepts the first day, one year after today and a leap day`() = runBlocking {
        for (typed in listOf("01/01/1980", "25/11/2027", "29/02/2024")) {
            val m = dated()
            m.fillWithDate(typed)
            assertNull(typed, m.state.value.startedOnError)
            assertTrue(typed, m.state.value.confirming)
        }
    }

    @Test fun `add sends the start date as YYYY-MM-DD and typing clears its error`() = runBlocking {
        fake.on("POST", STAFF, Answer.ok(StaffFixtures.row("s5", 20, "Noa Levi", listOf("trainer"))))
        val m = dated()
        m.fillWithDate("")
        m.setStartedOn("15/01/2020")
        assertNull(m.state.value.startedOnError)
        m.next()
        m.press()
        assertEquals("2020-01-15", body(STAFF)["started_on"]!!.jsonPrimitive.content)
    }
}
