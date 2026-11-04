package dev.omni.pilot.appointments.staff

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.staff.StaffFixtures.consultant
import dev.omni.pilot.appointments.staff.StaffFixtures.profile
import dev.omni.pilot.appointments.staff.StaffFixtures.provider
import dev.omni.pilot.appointments.staff.StaffFixtures.trainer
import dev.omni.pilot.appointments.staff.StaffFixtures.type
import dev.omni.pilot.staff.rolePowers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ProviderPickerTest {
    private val t1 = trainer("t1")
    private val t2 = trainer("t2")
    private val c1 = consultant("c1")
    private val c2 = consultant("c2")
    private val all = listOf(t1, c1, t2, c2)

    private fun ids(list: List<dev.omni.pilot.api.model.Provider>) = list.map { it.id }

    @Test fun `a trainer sees only themselves`() {
        assertEquals(listOf("t2"), ids(providerChoices(ActingRole.trainer, rolePowers(ActingRole.trainer), all, "t2", "b1")))
        assertTrue("a trainer without a card has nobody", providerChoices(ActingRole.trainer, rolePowers(ActingRole.trainer), all, null, "b1").isEmpty())
    }

    @Test fun `a consultant sees themselves and the trainers`() {
        assertEquals(listOf("t1", "c1", "t2"), ids(providerChoices(ActingRole.consultant, rolePowers(ActingRole.consultant), all, "c1", "b1")))
    }

    @Test fun `a consultant does not see a trainer whose profile is disabled or at another branch`() {
        val off = provider("t3", profile("trainer", enabled = false))
        val elsewhere = provider("t4", profile("trainer", branch = "b2"))
        assertEquals(listOf("c1", "t1"), ids(providerChoices(ActingRole.consultant, rolePowers(ActingRole.consultant), listOf(c1, off, elsewhere, t1, c2), "c1", "b1")))
    }

    @Test fun `a receptionist and a manager see every provider with an enabled profile at the branch`() {
        val off = provider("x1", profile("consultant", enabled = false))
        val elsewhere = provider("x2", profile("trainer", branch = "b2"))
        val none = provider("x3")
        val list = all + listOf(off, elsewhere, none)
        for (role in listOf(ActingRole.receptionist, ActingRole.manager)) {
            assertEquals(role.wire, listOf("t1", "c1", "t2", "c2"), ids(providerChoices(role, rolePowers(role), list, null, "b1")))
        }
    }

    @Test fun `a member has no providers to pick`() {
        assertTrue(providerChoices(ActingRole.member, rolePowers(ActingRole.member), all, null, "b1").isEmpty())
    }

    private val trainerSession = type("ts", "trainer_session")
    private val consultantMeeting = type("cm", "consultant_meeting")
    private val couples = type("cs", "couples_session")
    private val disabled = type("off", "trainer_session", enabled = false)
    private val types = listOf(trainerSession, consultantMeeting, couples, disabled)

    private fun typeIds(role: ActingRole, kind: String) = typesForRole(types, role, rolePowers(role), kind).map { it.id }

    @Test fun `a trainer books trainer sessions`() {
        assertEquals(listOf("ts"), typeIds(ActingRole.trainer, "trainer"))
    }

    @Test fun `a consultant books trainer sessions for a trainer and consultant meetings for themselves`() {
        assertEquals(listOf("ts"), typeIds(ActingRole.consultant, "trainer"))
        assertEquals(listOf("cm"), typeIds(ActingRole.consultant, "consultant"))
    }

    @Test fun `a receptionist books consultant meetings`() {
        assertEquals(listOf("cm"), typeIds(ActingRole.receptionist, "consultant"))
        assertTrue(typesForRole(listOf(trainerSession), ActingRole.receptionist, rolePowers(ActingRole.receptionist), "consultant").isEmpty())
    }

    @Test fun `a manager books the kind that matches the provider`() {
        assertEquals(listOf("ts"), typeIds(ActingRole.manager, "trainer"))
        assertEquals(listOf("cm"), typeIds(ActingRole.manager, "consultant"))
    }

    @Test fun `calendar types never include couples`() {
        for (role in ActingRole.entries) {
            for (kind in listOf("trainer", "consultant")) {
                assertTrue("$role/$kind", typeIds(role, kind).none { it == "cs" })
                assertTrue("$role/$kind explicit false", typesForRole(types, role, rolePowers(role), kind, couples = false).none { it.id == "cs" })
            }
        }
    }

    private fun coupleIds(role: ActingRole, kind: String) = typesForRole(types, role, rolePowers(role), kind, couples = true).map { it.id }

    @Test fun `a trainer provider offers the couples type`() {
        assertEquals(listOf("ts", "cs"), coupleIds(ActingRole.trainer, "trainer"))
        assertEquals(listOf("ts", "cs"), coupleIds(ActingRole.consultant, "trainer"))
        assertEquals(listOf("ts", "cs"), coupleIds(ActingRole.manager, "trainer"))
    }

    @Test fun `a consultant provider gets no couples type`() {
        assertEquals(listOf("cm"), coupleIds(ActingRole.consultant, "consultant"))
        assertEquals(listOf("cm"), coupleIds(ActingRole.manager, "consultant"))
        assertEquals(listOf("cm"), coupleIds(ActingRole.receptionist, "consultant"))
        assertTrue("a receptionist is never offered couples", coupleIds(ActingRole.receptionist, "trainer").none { it == "cs" })
        assertTrue(coupleIds(ActingRole.member, "trainer").isEmpty())
    }

    @Test fun `a disabled couples type is not offered`() {
        val off = type("csoff", "couples_session", enabled = false)
        assertTrue(typesForRole(listOf(trainerSession, off), ActingRole.trainer, rolePowers(ActingRole.trainer), "trainer", couples = true).none { it.id == "csoff" })
    }

    @Test fun `a member books nothing from the staff calendar`() {
        assertTrue(typeIds(ActingRole.member, "trainer").isEmpty())
    }

    @Test fun `the provider kind follows the role`() {
        assertEquals("trainer", providerKindFor(ActingRole.trainer, rolePowers(ActingRole.trainer), t1, "t1"))
        assertEquals("consultant", providerKindFor(ActingRole.receptionist, rolePowers(ActingRole.receptionist), c1, null))
        assertEquals("consultant", providerKindFor(ActingRole.consultant, rolePowers(ActingRole.consultant), c1, "c1"))
        assertEquals("trainer", providerKindFor(ActingRole.consultant, rolePowers(ActingRole.consultant), t1, "c1"))
        assertEquals("consultant", providerKindFor(ActingRole.manager, rolePowers(ActingRole.manager), c1, null))
        assertEquals("trainer", providerKindFor(ActingRole.manager, rolePowers(ActingRole.manager), t1, null))
        assertEquals("trainer", providerKindFor(ActingRole.manager, rolePowers(ActingRole.manager), provider("both", profile("trainer"), profile("consultant")), null))
    }
}

class ProviderPickerPermissionTest {
    private val t1 = trainer("t1")
    private val c1 = consultant("c1")
    private val all = listOf(t1, c1, trainer("t2"), consultant("c2"))
    private val newRoles = listOf(ActingRole.vice_manager, ActingRole.fitness_manager, ActingRole.area_manager, ActingRole.chain_admin)

    @Test fun `the manager family sees every provider and any kind, with or without an own card`() {
        for (role in newRoles) {
            assertEquals(role.wire, listOf("t1", "c1", "t2", "c2"), providerChoices(role, rolePowers(role), all, "c1", "b1").map { it.id })
            assertEquals(role.wire, "consultant", providerKindFor(role, rolePowers(role), c1, "c1x"))
            assertEquals(role.wire, "trainer", providerKindFor(role, rolePowers(role), t1, "c1"))
            val types = listOf(type("ts", "trainer_session"), type("cm", "consultant_meeting"))
            assertEquals(listOf("ts"), typesForRole(types, role, rolePowers(role), "trainer").map { it.id })
            assertEquals(listOf("cm"), typesForRole(types, role, rolePowers(role), "consultant").map { it.id })
        }
    }

    @Test fun `a receptionist is meetings only and a consultant keeps own column plus trainers`() {
        val p = rolePowers(ActingRole.receptionist)
        assertTrue(p.meetingsOnly)
        assertEquals("consultant", providerKindFor(ActingRole.receptionist, p, c1, null))
        assertEquals(listOf("t1", "c1", "t2"), providerChoices(ActingRole.consultant, rolePowers(ActingRole.consultant), all, "c1", "b1").map { it.id })
        assertTrue(!rolePowers(ActingRole.consultant).seesAllProviders)
    }

    @Test fun `a role without the permissions sees no providers and books nothing`() {
        val none = dev.omni.pilot.staff.staffPowers(emptySet(), ActingRole.manager)
        assertTrue(providerChoices(ActingRole.manager, none, all, null, "b1").isEmpty())
        assertTrue(typesForRole(listOf(type("ts", "trainer_session")), ActingRole.manager, none, "trainer").isEmpty())
    }
}
