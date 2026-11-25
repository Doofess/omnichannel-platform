package dev.omni.pilot.ui

import dev.omni.pilot.api.ActingRole
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class RoleIconsTest {
    private val pairs = listOf(
        "trainer" to "Barbell", "consultant" to "ClipboardText", "receptionist" to "Waiter", "manager" to "Briefcase",
        "vice_manager" to "ShieldCheck", "fitness_manager" to "Medal", "area_manager" to "GlobeHemisphereEast", "chain_admin" to "Crown",
    )

    @Test fun `each role has its icon`() {
        for ((role, name) in pairs) assertEquals(role, name, roleIcon(role)?.name)
    }

    @Test fun `every acting role except member has an icon`() {
        for (r in ActingRole.values().filter { it != ActingRole.member }) assertNotNull(r.wire, roleIcon(r.wire))
    }

    @Test fun `a member and an unknown word have none`() {
        assertNull(roleIcon("member"))
        assertNull(roleIcon("janitor"))
        assertNull(roleIcon(""))
    }

    @Test fun `no role icon mirrors in right to left`() {
        for ((role, _) in pairs) assertFalse(role, roleIcon(role)!!.autoMirror)
    }
}
