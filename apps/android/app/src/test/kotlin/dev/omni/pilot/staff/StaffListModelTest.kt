package dev.omni.pilot.staff

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.StaffRow
import dev.omni.pilot.api.model.StaffRowState
import dev.omni.pilot.staff.StaffFixtures.STAFF
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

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

    @Test fun `a vice manager gets neither action on a row holding manager, and none on their own row's Remove`() {
        val m = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.vice_manager, "s1"))
        val boss = row("s9", listOf("manager", "trainer"))
        assertFalse(m.mayChange(boss))
        assertFalse(m.mayRemove(boss))
        val own = row("s1", listOf("vice_manager"))
        assertTrue(m.mayChange(own))
        assertFalse(m.mayRemove(own))
        val peer = row("s2", listOf("vice_manager", "consultant"))
        assertTrue(m.mayChange(peer))
        assertTrue(m.mayRemove(peer))
    }

    @Test fun `names edit follows staff admin and the rank rule`() {
        val m = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.vice_manager, "s1"))
        assertFalse(m.mayEditNames(row("s9", listOf("manager", "trainer"))))
        assertTrue(m.mayEditNames(row("s2", listOf("vice_manager", "consultant"))))
        assertTrue(m.mayEditNames(row("s3", listOf("trainer"))))
    }

    @Test fun `a branch manager may change but not remove a row holding manager`() {
        val m = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager, "s1"))
        val peer = row("s4", listOf("manager", "trainer"))
        assertTrue(m.mayChange(peer))
        assertFalse(m.mayRemove(peer))
        assertTrue(m.mayRemove(row("s2", listOf("trainer"))))
    }

    @Test fun `an area manager may change a row holding manager`() {
        val m = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.area_manager))
        assertTrue(m.mayChange(row("s9", listOf("manager"))))
        assertFalse("a chain admin ranks above", m.mayChange(row("s8", listOf("chain_admin"))))
    }
}
