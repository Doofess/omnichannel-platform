package dev.omni.pilot.desk

import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DeskApprovalsModelTest {
    private val fake = FakeApi()

    @Test fun `load sends the acting role`() = runBlocking {
        fake.on("GET", DeskFixtures.BASE, DeskFixtures.list(DeskFixtures.json(id = "d1"), DeskFixtures.json(id = "d2")))
        val m = DeskApprovalsModel(fake.api, DeskFixtures.acting(fake))
        m.load()
        val sent = fake.requestsTo("GET", DeskFixtures.BASE).single()
        assertEquals("receptionist", sent.headers["x-acting-role"])
        assertEquals(listOf("d1", "d2"), m.state.value.items.map { it.id })
        assertTrue(m.state.value.loaded)
        assertNull(m.state.value.error)
    }

    @Test fun `failure sets error and keeps the rows shown`() = runBlocking {
        fake.on("GET", DeskFixtures.BASE, DeskFixtures.list(DeskFixtures.json()), Answer.problem(403, "STAFF_GRANT_REQUIRED"), Answer.NetworkFailure)
        val m = DeskApprovalsModel(fake.api, DeskFixtures.acting(fake))
        m.load()
        m.reload()
        assertEquals("STAFF_GRANT_REQUIRED", m.state.value.error)
        assertEquals(1, m.state.value.items.size)
        m.reload()
        assertEquals(K.COMMON_NETWORK_ERROR, m.state.value.error)
    }

    @Test fun `a good read clears the error`() = runBlocking {
        fake.on("GET", DeskFixtures.BASE, Answer.problem(403, "STAFF_GRANT_REQUIRED"), DeskFixtures.list())
        val m = DeskApprovalsModel(fake.api, DeskFixtures.acting(fake))
        m.load()
        assertEquals("STAFF_GRANT_REQUIRED", m.state.value.error)
        m.reload()
        assertNull(m.state.value.error)
        assertTrue(m.state.value.loaded)
    }

    @Test fun `deskName joins two different names and falls back`() {
        val ctx = StringContext(Lang.en, Form.slash)
        assertEquals("Dana", deskName(DeskFixtures.item(member = "m1" to "Dana"), ctx))
        assertEquals("Dana / Noa", deskName(DeskFixtures.item(member = "m1" to "Dana", staff = "s1" to "Noa"), ctx))
        assertEquals("Dana", deskName(DeskFixtures.item(member = "m1" to "Dana", staff = "s1" to "Dana"), ctx))
        assertEquals("Noa", deskName(DeskFixtures.item(member = null, staff = "s1" to "Noa"), ctx))
        assertEquals("Name not set", deskName(DeskFixtures.item(member = "m1" to "  "), ctx))
        assertEquals("No member or staff with this phone", deskName(DeskFixtures.item(member = null), ctx))
    }
}
