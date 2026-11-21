package dev.omni.pilot.branch.edit

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.requests.RequestFixtures
import dev.omni.pilot.testing.FakeApi
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CardRulesTest {
    private val fake = FakeApi()
    private fun acting(role: ActingRole, staffId: String?, vararg permissions: String) =
        ActingContext(fake.api, "b1", role, RequestFixtures.me(role, staffId, *permissions))

    @Test fun `an own trainer card gives Owner`() {
        assertEquals(CardViewer.Owner, cardViewer(acting(ActingRole.trainer, "s1"), "s1"))
    }

    @Test fun `a vice manager on another card gives Manager through cards manage, never the name`() {
        val withPermission = acting(ActingRole.vice_manager, "s9", "cards.manage")
        assertEquals(CardViewer.Manager, cardViewer(withPermission, "s1"))
        // The same role without the permission in its list is just another viewer.
        assertEquals(CardViewer.Other, cardViewer(acting(ActingRole.vice_manager, "s9"), "s1"))
    }

    @Test fun `a trainer on another card gives Other`() {
        assertEquals(CardViewer.Other, cardViewer(acting(ActingRole.trainer, "s9"), "s1"))
    }

    @Test fun `a member is never the owner, even with the same id`() {
        assertEquals(CardViewer.Other, cardViewer(acting(ActingRole.member, "s1"), "s1"))
    }

    @Test fun `a manager on their own card is the owner`() {
        assertEquals(CardViewer.Owner, cardViewer(acting(ActingRole.manager, "s1", "cards.manage"), "s1"))
    }

    @Test fun `the card page gives Edit to the owner and a manager, Manage to cards manage, and nothing to anyone else`() {
        assertEquals(CardButtons(edit = true, manage = false), cardButtons(acting(ActingRole.trainer, "s1"), "s1"))
        assertEquals(CardButtons(edit = true, manage = true), cardButtons(acting(ActingRole.vice_manager, "s9", "cards.manage"), "s1"))
        assertEquals(CardButtons(edit = true, manage = true), cardButtons(acting(ActingRole.manager, "s1", "cards.manage"), "s1"))
        assertEquals(CardButtons(edit = false, manage = false), cardButtons(acting(ActingRole.trainer, "s9"), "s1"))
        assertEquals(CardButtons(edit = false, manage = false), cardButtons(acting(ActingRole.member, "s1"), "s1"))
        assertEquals(CardButtons(edit = false, manage = false), cardButtons(acting(ActingRole.vice_manager, "s9"), "s1"))
    }

    @Test fun `upload needs trainer, consultant or cards manage, or the owner's own card in any staff role`() {
        val receptionist = acting(ActingRole.receptionist, "s1")
        assertFalse(mayUploadCardFiles(ActingRole.receptionist, receptionist.staff))
        assertTrue(mayUploadCardFiles(ActingRole.receptionist, receptionist.staff, owner = true))
        assertTrue(mayUploadCardFiles(ActingRole.trainer, receptionist.staff))
        assertTrue(mayUploadCardFiles(ActingRole.consultant, receptionist.staff))
        val manager = acting(ActingRole.vice_manager, "s9", "cards.manage")
        assertTrue(mayUploadCardFiles(ActingRole.vice_manager, manager.staff))
        val fitness = acting(ActingRole.fitness_manager, "s2")
        assertTrue(mayUploadCardFiles(ActingRole.fitness_manager, fitness.staff, owner = true))
    }

    @Test fun `the background stays with trainer, consultant and cards manage, even on the owner's own card`() {
        val receptionist = acting(ActingRole.receptionist, "s1")
        assertFalse(mayUploadCardBackground(ActingRole.receptionist, receptionist.staff))
        assertTrue(mayUploadCardBackground(ActingRole.trainer, receptionist.staff))
        assertTrue(mayUploadCardBackground(ActingRole.consultant, receptionist.staff))
        assertTrue(mayUploadCardBackground(ActingRole.vice_manager, acting(ActingRole.vice_manager, "s9", "cards.manage").staff))
    }

    @Test fun `the phone switch is offered to the owner always and to a manager only while on`() {
        assertTrue(phoneSwitchOffered(CardViewer.Owner, false))
        assertTrue(phoneSwitchOffered(CardViewer.Owner, true))
        assertFalse(phoneSwitchOffered(CardViewer.Manager, false))
        assertTrue(phoneSwitchOffered(CardViewer.Manager, true))
        assertFalse(phoneSwitchOffered(CardViewer.Other, true))
    }

    @Test fun `a link needs https, a host, no credentials and at most 300 characters`() {
        assertTrue(linkLooksValid(""))
        assertTrue(linkLooksValid("  "))
        assertTrue(linkLooksValid("https://instagram.com/noa"))
        assertFalse(linkLooksValid("http://instagram.com/noa"))
        assertFalse(linkLooksValid("instagram.com/noa"))
        assertFalse(linkLooksValid("https://user:pw@instagram.com/noa"))
        assertFalse(linkLooksValid("https://"))
        assertFalse(linkLooksValid("https://example.com/" + "a".repeat(300)))
    }

    @Test fun `there are eight networks`() {
        assertEquals(8, SOCIAL_PLATFORMS.size)
        assertEquals(SOCIAL_PLATFORMS.size, SOCIAL_PLATFORMS.map { it.name }.toSet().size)
    }
}
