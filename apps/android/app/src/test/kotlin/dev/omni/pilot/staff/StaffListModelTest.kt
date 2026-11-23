package dev.omni.pilot.staff

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.StaffRow
import dev.omni.pilot.api.model.StaffRowAccess
import dev.omni.pilot.api.model.StaffRowState
import dev.omni.pilot.staff.StaffFixtures.STAFF
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import dev.omni.pilot.api.ClientToMove

/** Port of the desktop staff list cases (plan 36, Task 8) at model level. */
class StaffListModelTest {
    private val fake = FakeApi()

    private fun row(id: String, roles: List<String>) = StaffRow(id, 1, "N", null, StaffRowState.ACTIVE, roles, 1)

    @Test fun `load reads the list as the server sends it, in staff number order`() = runBlocking {
        fake.on("GET", STAFF, StaffFixtures.list(StaffFixtures.row("s1", 3, "Dana", listOf("manager")), StaffFixtures.row("s2", 12, "Avi", listOf("trainer"))))
        val m = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager))
        m.load()
        assertEquals(listOf("s1", "s2"), m.state.value.rows.map { it.staff_id })
        assertTrue(m.state.value.loaded)
        assertEquals("manager", fake.requestsTo("GET", STAFF).single().headers["x-acting-role"])
    }

    @Test fun `a role without staff admin reads nothing`() = runBlocking {
        val m = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.fitness_manager))
        m.load()
        assertEquals(0, fake.requests.size)
    }

    @Test fun `a failed read keeps the rows and sets the error, a good one clears it`() = runBlocking {
        var fail = false
        fake.on("GET", STAFF) { if (fail) Answer.problem(500, "INTERNAL") else StaffFixtures.list(StaffFixtures.row("s2", 12, "Avi", listOf("trainer"))) }
        val m = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager))
        m.load()
        fail = true
        m.load()
        assertEquals(1, m.state.value.rows.size)
        assertNotNull(m.state.value.error)
        fail = false
        m.load()
        assertEquals(null, m.state.value.error)
    }

    @Test fun `a vice manager gets no Change roles on a row holding manager, and never the access switch`() {
        val m = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.vice_manager, "s1"))
        val boss = row("s9", listOf("manager", "trainer"))
        assertFalse(m.mayChange(boss))
        assertFalse(m.mayAccess(boss))
        val own = row("s1", listOf("vice_manager"))
        assertTrue(m.mayChange(own))
        assertFalse(m.mayAccess(own))
        val peer = row("s2", listOf("vice_manager", "consultant"))
        assertTrue(m.mayChange(peer))
        // The vice manager holds no staff.access (D499): not even a peer row gets the switch.
        assertFalse(m.mayAccess(peer))
    }

    @Test fun `names edit follows staff admin and the rank rule`() {
        val m = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.vice_manager, "s1"))
        assertFalse(m.mayEditNames(row("s9", listOf("manager", "trainer"))))
        assertTrue(m.mayEditNames(row("s2", listOf("vice_manager", "consultant"))))
        assertTrue(m.mayEditNames(row("s3", listOf("trainer"))))
    }

    @Test fun `a branch manager may change but not switch the access of a row holding manager`() {
        val m = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager, "s1"))
        val peer = row("s4", listOf("manager", "trainer"))
        assertTrue(m.mayChange(peer))
        assertFalse(m.mayAccess(peer))
        assertTrue(m.mayAccess(row("s2", listOf("trainer"))))
    }

    @Test fun `an area manager may change a row holding manager`() {
        val m = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.area_manager))
        assertTrue(m.mayChange(row("s9", listOf("manager"))))
        assertFalse("a chain admin ranks above", m.mayChange(row("s8", listOf("chain_admin"))))
    }

    @Test fun `the access switch needs staff access, not the own row, and every role grantable`() {
        val m = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager, "s1"))
        assertFalse(m.mayAccess(row("s1", listOf("trainer"))))
        assertFalse(m.mayAccess(row("s9", listOf("manager"))))
        assertTrue(m.mayAccess(row("s2", listOf("trainer", "receptionist"))))
        assertTrue(m.mayAccess(StaffRow("s3", 3, "N", null, StaffRowState.ACTIVE, listOf("trainer"), 1, access = StaffRowAccess.OFF)))
        val area = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.area_manager, "s1"))
        assertTrue(area.mayAccess(row("s9", listOf("manager", "trainer"))))
    }

    @Test fun `futureCount reads the count and gives null when the read fails`() = runBlocking {
        val m = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager, "s1"))
        fake.on("GET", "$STAFF/s2/future-appointments", Answer.ok("""{"count":4}"""))
        assertEquals(4, m.futureCount(row("s2", listOf("trainer"))))
        fake.on("GET", "$STAFF/s2/future-appointments", Answer.problem(500, "INTERNAL"))
        assertEquals(null, m.futureCount(row("s2", listOf("trainer"))))
    }

    @Test fun `setAccess sends OFF with the row version, reads the list again and clears the saving mark`() = runBlocking {
        fake.on("GET", STAFF, StaffFixtures.list(StaffFixtures.row("s2", 12, "Avi", listOf("trainer"), version = 3, access = "off")))
        fake.on("PUT", "$STAFF/s2/access", Answer.ok(StaffFixtures.row("s2", 12, "Avi", listOf("trainer"), version = 3, access = "off")))
        val m = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager, "s1"))
        m.setAccess(StaffRow("s2", 12, "Avi", null, StaffRowState.ACTIVE, listOf("trainer"), 2), on = false)
        val b = Json.parseToJsonElement(fake.requestsTo("PUT", "$STAFF/s2/access").single().body).jsonObject
        assertEquals("off", b["access"]!!.jsonPrimitive.content)
        assertEquals(2, b["expected_version"]!!.jsonPrimitive.int)
        assertEquals(StaffRowAccess.OFF, m.state.value.rows.single().access)
        assertEquals(null, m.state.value.savingId)
        assertEquals(null, m.state.value.accessError)
    }

    @Test fun `setAccess on sends ON`() = runBlocking {
        fake.on("GET", STAFF, StaffFixtures.list(StaffFixtures.row("s2", 12, "Avi", listOf("trainer"), version = 4)))
        fake.on("PUT", "$STAFF/s2/access", Answer.ok(StaffFixtures.row("s2", 12, "Avi", listOf("trainer"), version = 4)))
        val m = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager, "s1"))
        m.setAccess(StaffRow("s2", 12, "Avi", null, StaffRowState.ACTIVE, listOf("trainer"), 3, access = StaffRowAccess.OFF), on = true)
        val b = Json.parseToJsonElement(fake.requestsTo("PUT", "$STAFF/s2/access").single().body).jsonObject
        assertEquals("on", b["access"]!!.jsonPrimitive.content)
    }

    @Test fun `a VERSION_CONFLICT reads the list again and keeps the error`() = runBlocking {
        fake.on("GET", STAFF, StaffFixtures.list(StaffFixtures.row("s2", 12, "Avi", listOf("trainer"), version = 5)))
        fake.on("PUT", "$STAFF/s2/access", Answer.problem(409, "VERSION_CONFLICT"))
        val m = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager, "s1"))
        m.setAccess(row("s2", listOf("trainer")), on = false)
        assertEquals(1, fake.requestsTo("GET", STAFF).size)
        assertEquals(5, m.state.value.rows.single().version)
        assertNotNull(m.state.value.accessError)
        assertEquals(null, m.state.value.savingId)
    }

    @Test fun `another server error keeps the error and does not read the list`() = runBlocking {
        fake.on("PUT", "$STAFF/s2/access", Answer.problem(403, "STAFF_ACCESS_SELF"))
        val m = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager, "s1"))
        m.setAccess(row("s2", listOf("trainer")), on = false)
        assertNotNull(m.state.value.accessError)
        assertEquals(0, fake.requestsTo("GET", STAFF).size)
    }

    @Test fun `turning access on answered CLIENT_MOVE_CONFIRMATION_REQUIRED returns the client and shows no error, and the yes resends with move_client`() = runBlocking {
        val url = "$STAFF/s2/access"
        fake.on(
            "PUT", url,
            Answer.problem(409, "CLIENT_MOVE_CONFIRMATION_REQUIRED", """"client":{"member_id":"m7","name":"Dana Levi","workouts_left":4}"""),
            Answer.ok(StaffFixtures.row("s2", 12, "Avi", listOf("trainer"), version = 4)),
        )
        fake.on("GET", STAFF, StaffFixtures.list(StaffFixtures.row("s2", 12, "Avi", listOf("trainer"), version = 4)))
        val m = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager, "s1"))
        val off = StaffRow("s2", 12, "Avi", null, StaffRowState.ACTIVE, listOf("trainer"), 3, access = StaffRowAccess.OFF)
        val ask = m.setAccess(off, on = true)
        assertEquals(ClientToMove("m7", "Dana Levi", 4), ask)
        assertEquals(null, m.state.value.accessError)
        assertEquals(null, m.state.value.savingId)
        assertFalse("move_client" in Json.parseToJsonElement(fake.requestsTo("PUT", url)[0].body).jsonObject)
        assertEquals(0, fake.requestsTo("GET", STAFF).size)
        assertEquals(null, m.setAccess(off, on = true, moveClient = true))
        val b = Json.parseToJsonElement(fake.requestsTo("PUT", url)[1].body).jsonObject
        assertEquals("true", b["move_client"]!!.jsonPrimitive.content)
        assertEquals("on", b["access"]!!.jsonPrimitive.content)
    }

    @Test fun `a plain access write returns null`() = runBlocking {
        fake.on("PUT", "$STAFF/s2/access", Answer.problem(403, "STAFF_ACCESS_SELF"))
        val m = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager, "s1"))
        assertEquals(null, m.setAccess(row("s2", listOf("trainer")), on = false))
    }

    @Test fun `turning access on answered CLIENT_LINKED_TO_PARTNER shows the error and asks no move question`() = runBlocking {
        fake.on("PUT", "$STAFF/s2/access", Answer.problem(409, "CLIENT_LINKED_TO_PARTNER"))
        val m = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager, "s1"))
        val off = StaffRow("s2", 12, "Avi", null, StaffRowState.ACTIVE, listOf("trainer"), 3, access = StaffRowAccess.OFF)
        assertEquals(null, m.setAccess(off, on = true))
        assertEquals("CLIENT_LINKED_TO_PARTNER", m.state.value.accessError)
    }
}
