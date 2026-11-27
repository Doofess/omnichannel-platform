package dev.omni.pilot.home

import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.MeFixtures
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.requests.RequestFixtures
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class HomeScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val me: Me = OmniJson.json.decodeFromString(Me.serializer(), MeFixtures.withAdmission("admitted"))

    private fun vm(role: ActingRole) = HomeViewModel(fake.api, ActingContext(fake.api, "b1", role, me))
    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun shown(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun tourVm(role: ActingRole, me: Me) = HomeViewModel(fake.api, ActingContext(fake.api, "b1", role, me))

    private fun titleIcon(): String = rule.onNodeWithTag("title-icon").fetchSemanticsNode().config[dev.omni.pilot.ui.glass.TitleIconName]

    @Test fun `the title icon is the moon at night, for staff too`() {
        rule.setOmni {
            HomeScreen(tourVm(ActingRole.receptionist, dev.omni.pilot.appointments.staff.ToursFixtures.receptionist()), onOpen = {}, now = { jerusalem(23) })
        }
        assertEquals("MoonStars", titleIcon())
    }

    @Test fun `the title icon is the moon behind a cloud in the evening`() {
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        rule.setOmni { HomeScreen(vm(ActingRole.member), onOpen = {}, name = "Dana Levi", now = { jerusalem(18) }) }
        assertEquals("CloudMoon", titleIcon())
    }

    private fun types(vararg kinds: String) =
        fake.on("GET", "/branches/b1/appointment-types", page(kinds.mapIndexed { i, k -> dev.omni.pilot.appointments.staff.StaffFixtures.typeJson("t$i", k) }))

    @Test fun `a receptionist's card reads New appointment and runs its callback`() {
        types("consultant_meeting")
        var started = 0
        rule.setOmni { HomeScreen(tourVm(ActingRole.receptionist, dev.omni.pilot.appointments.staff.ToursFixtures.receptionist()), onOpen = {}, onNewAppointment = { started++ }) }
        rule.waitUntil(5_000) { exists("home-new-appointment") }
        assertTrue(shown(hebrew(K.CALENDAR_NEW_APPOINTMENT)))
        assertTrue(!exists("home-new-tour"))
        rule.onNodeWithTag("home-new-appointment").performClick()
        assertEquals(1, started)
        assertTrue(!exists("next-appointment"))
    }

    @Test fun `a manager and a trainer get the New appointment card`() {
        types("trainer_session", "consultant_meeting")
        rule.setOmni { HomeScreen(tourVm(ActingRole.manager, dev.omni.pilot.appointments.staff.ToursFixtures.manager()), onOpen = {}) }
        rule.waitUntil(5_000) { exists("home-new-appointment") }
    }

    @Test fun `a trainer gets the New appointment card`() {
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        fake.on("GET", "/branches/b1/me/card", Answer.ok(dev.omni.pilot.appointments.staff.StaffFixtures.cardOk))
        types("trainer_session")
        rule.setOmni { HomeScreen(tourVm(ActingRole.trainer, dev.omni.pilot.appointments.staff.ToursFixtures.trainer()), onOpen = {}) }
        rule.waitUntil(5_000) { exists("home-new-appointment") }
    }

    @Test fun `a role that cannot book gets no card and reads no types`() {
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        types("trainer_session", "consultant_meeting")
        rule.setOmni { HomeScreen(tourVm(ActingRole.fitness_manager, dev.omni.pilot.appointments.staff.ToursFixtures.me(ActingRole.fitness_manager, "f9", "tours.read")), onOpen = {}) }
        rule.waitForIdle()
        assertTrue(!exists("home-new-appointment") && !exists("home-new-tour"))
        assertTrue(fake.requests.none { it.path.contains("appointment-types") })
    }

    private fun memberHome(trainer: Boolean = true, bookable: Boolean = true, book: () -> Unit = {}) {
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberFixtures.member(trainer = trainer, bookable = bookable)))
        rule.setOmni { HomeScreen(vm(ActingRole.member), onOpen = {}, onBookSelf = book) }
        rule.waitUntil(5_000) { shown(hebrew(K.APPOINTMENTS_EMPTY_UPCOMING)) }
        rule.waitForIdle()
    }

    @Test fun `a member with a trainer gets Book with the trainer, which runs its callback`() {
        var booked = 0
        memberHome(book = { booked++ })
        rule.waitUntil(5_000) { exists("home-book-self") }
        assertTrue(shown(hebrew(K.APPOINTMENTS_BOOK_WITH, "trainer" to "Noa")))
        rule.onNodeWithTag("home-book-self").performClick()
        assertEquals(1, booked)
    }

    @Test fun `an inactive member, and one without a trainer, get no card`() {
        memberHome(bookable = false)
        assertTrue(!exists("home-book-self"))
    }

    @Test fun `a member without a trainer gets no card`() {
        memberHome(trainer = false)
        assertTrue(!exists("home-book-self"))
    }

    @Test fun `the next appointment card shows its title and opens the appointment`() {
        fake.on("GET", "/branches/b1/appointments", page(listOf(MemberFixtures.appointment("a1"))))
        var opened: String? = null
        rule.setOmni { HomeScreen(vm(ActingRole.member), onOpen = { opened = it }) }
        rule.waitUntil(5_000) { exists("next-appointment") }
        assertTrue(shown(hebrew(K.HOME_NEXT_TITLE)))
        rule.onNodeWithTag("next-appointment").performClick()
        assertEquals("a1", opened)
    }

    @Test fun `with nothing upcoming the empty line shows`() {
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        rule.setOmni { HomeScreen(vm(ActingRole.member), onOpen = {}) }
        rule.waitUntil(5_000) { shown(hebrew(K.APPOINTMENTS_EMPTY_UPCOMING)) }
        assertTrue(!exists("next-appointment"))
    }

    @Test fun `a member's Home shows no link request card and reads no link requests`() {
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        rule.setOmni { HomeScreen(vm(ActingRole.member), onOpen = {}) }
        rule.waitUntil(5_000) { shown(hebrew(K.APPOINTMENTS_EMPTY_UPCOMING)) }
        assertTrue(!exists("couple-decline-dialog"))
        assertTrue(!shown(hebrew(K.TABS_COMING_SOON)))
        assertTrue(fake.requests.none { it.path.contains("couple-requests") })
    }

    @Test fun `a manager sees no card and no empty line`() {
        rule.setOmni { HomeScreen(vm(ActingRole.manager), onOpen = {}) }
        rule.waitForIdle()
        assertTrue(!exists("next-appointment"))
        assertTrue(!shown(hebrew(K.APPOINTMENTS_EMPTY_UPCOMING)))
        assertEquals(0, fake.requests.size)
    }

    // The title is the greeting by the Jerusalem hour plus the person's name (L12).
    private fun jerusalem(h: Int, m: Int = 0, s: Int = 0): Instant =
        java.time.LocalDateTime.of(2026, 11, 3, h, m, s).atZone(dev.omni.pilot.calendar.JerusalemTime.ZONE).toInstant()

    @Test fun `the title is the morning greeting and the name, for a member and for a trainer`() {
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        fake.on("GET", "/branches/b1/me/card", Answer.ok(dev.omni.pilot.appointments.staff.StaffFixtures.cardOk))
        rule.setOmni(dev.omni.pilot.strings.Lang.en) { HomeScreen(vm(ActingRole.member), onOpen = {}, name = "Dana Levi", now = { jerusalem(9) }) }
        rule.waitForIdle()
        assertTrue(shown("Good morning, Dana Levi"))
    }

    @Test fun `a trainer's title is the greeting and the name`() {
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        fake.on("GET", "/branches/b1/me/card", Answer.ok(dev.omni.pilot.appointments.staff.StaffFixtures.cardOk))
        rule.setOmni(dev.omni.pilot.strings.Lang.en) {
            HomeScreen(tourVm(ActingRole.trainer, dev.omni.pilot.appointments.staff.ToursFixtures.trainer()), onOpen = {}, name = "Dana Levi", now = { jerusalem(9) })
        }
        rule.waitForIdle()
        assertTrue(shown("Good morning, Dana Levi"))
    }

    @Test fun `with no name the title is the greeting alone`() {
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        rule.setOmni(dev.omni.pilot.strings.Lang.en) { HomeScreen(vm(ActingRole.member), onOpen = {}, name = null, now = { jerusalem(9) }) }
        rule.waitForIdle()
        assertTrue(shown("Good morning"))
    }

    @Test fun `at 13 00 the title is the afternoon greeting`() {
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        rule.setOmni(dev.omni.pilot.strings.Lang.en) { HomeScreen(vm(ActingRole.member), onOpen = {}, name = "Dana Levi", now = { jerusalem(13) }) }
        rule.waitForIdle()
        assertTrue(shown("Good afternoon, Dana Levi"))
    }

    @Test fun `a Home left open across 12 00 changes its greeting by itself`() {
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        var t = jerusalem(11, 59, 30)
        rule.setOmni(dev.omni.pilot.strings.Lang.en) { HomeScreen(vm(ActingRole.member), onOpen = {}, name = "Dana Levi", now = { t }) }
        rule.waitForIdle()
        assertTrue(shown("Good morning, Dana Levi"))
        assertEquals("SunHorizon", titleIcon())
        rule.mainClock.autoAdvance = false
        t = jerusalem(12, 0, 1)
        rule.mainClock.advanceTimeBy(31_000)
        rule.waitForIdle()
        assertTrue(shown("Good afternoon, Dana Levi"))
        assertEquals("Sun", titleIcon())
    }

    @Test fun `a Home that comes back to the front reads the hour again`() {
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        var t = jerusalem(9)
        val owner = object : androidx.lifecycle.LifecycleOwner {
            val registry = androidx.lifecycle.LifecycleRegistry.createUnsafe(this)
            override val lifecycle: androidx.lifecycle.Lifecycle get() = registry
        }
        owner.registry.currentState = androidx.lifecycle.Lifecycle.State.RESUMED
        rule.setOmni(dev.omni.pilot.strings.Lang.en) {
            androidx.compose.runtime.CompositionLocalProvider(androidx.lifecycle.compose.LocalLifecycleOwner provides owner) {
                HomeScreen(vm(ActingRole.member), onOpen = {}, name = "Dana Levi", now = { t })
            }
        }
        rule.waitForIdle()
        assertTrue(shown("Good morning, Dana Levi"))
        // The phone slept through 12:00 and 17:00: the wait for the next change did not run meanwhile.
        owner.registry.currentState = androidx.lifecycle.Lifecycle.State.STARTED
        t = jerusalem(18)
        owner.registry.currentState = androidx.lifecycle.Lifecycle.State.RESUMED
        rule.waitForIdle()
        assertTrue(shown("Good evening, Dana Levi"))
    }

    // Requests (plan 34): a role that decides or files credit requests sees them on Home, whether or not it has a next card.
    private val now = Instant.parse("2026-11-03T08:00:00Z")
    private val managerMe = RequestFixtures.me(ActingRole.manager, "s1", "requests.decide_free_workout", "requests.decide_no_charge")
    private val trainerMe = RequestFixtures.me(ActingRole.trainer, "s3", "credits.request_free_workout", "credits.request_no_charge")
    private val requestsPath = RequestFixtures.BASE
    private val card = Answer.ok(
        """{"card":{"staff_id":"s3","display_name":"Noa","roles":["trainer"],"bio":null,"photo":null,"background":null,""" +
            """"certificates":[],"social_links":[],"phone":null,"version":0}}""",
    )

    private fun homeWith(role: ActingRole, me: Me) {
        val acting = ActingContext(fake.api, "b1", role, me)
        rule.setOmni { HomeScreen(HomeViewModel(fake.api, acting), onOpen = {}) }
    }

    // Requests moved to the Activity tab (S34): Home has no requests section and reads no requests.
    @Test fun `a manager's Home has no requests section and reads no credit requests`() {
        homeWith(ActingRole.manager, managerMe)
        rule.waitUntil(5_000) { exists("home-members") }
        rule.waitForIdle()
        assertTrue(!exists("requests-section") && !exists("request-card"))
        assertTrue(fake.requests.none { it.path.contains("credit-requests") })
    }

    @Test fun `a trainer's Home shows the next appointment and no requests`() {
        fake.on("GET", "/branches/b1/me/card", card)
        fake.on("GET", "/branches/b1/appointments", page(listOf(MemberFixtures.appointment("a1"))))
        homeWith(ActingRole.trainer, trainerMe)
        rule.waitUntil(5_000) { exists("next-appointment") }
        assertTrue(!exists("requests-section") && !exists("request-card"))
        assertTrue(fake.requests.none { it.path.contains("credit-requests") })
    }

    // Sales (plan 35): the card shows by permission, never by role name, and needs no request or next-appointment card.
    @Test fun `a manager's Home shows the Sales card and opens it`() {
        val me = RequestFixtures.me(ActingRole.manager, "s1", "reports.branch_totals", "price_list.read", "history.read_counts")
        var opened = 0
        rule.setOmni { HomeScreen(HomeViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, me)), onOpen = {}, onSales = { opened++ }) }
        rule.waitUntil(5_000) { exists("home-sales") }
        assertTrue(shown(hebrew(K.SALES_TITLE)))
        assertTrue("the card replaces the coming-soon line", !shown(hebrew(K.TABS_COMING_SOON)))
        rule.onNodeWithTag("home-sales").performClick()
        assertEquals(1, opened)
        assertEquals(0, fake.requests.size)
    }

    @Test fun `a receptionist with only the price list sees the Sales card`() {
        val me = RequestFixtures.me(ActingRole.receptionist, "s2", "price_list.read", "history.read_counts", "history.read_amounts")
        rule.setOmni { HomeScreen(HomeViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.receptionist, me)), onOpen = {}) }
        rule.waitUntil(5_000) { exists("home-sales") }
    }

    // Staff (plan 36): the card shows by the staff.admin permission, never by role name.
    @Test fun `a role with staff admin sees the Staff card and opens it`() {
        val me = RequestFixtures.me(ActingRole.vice_manager, "s1", "staff.admin")
        var opened = 0
        rule.setOmni { HomeScreen(HomeViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.vice_manager, me)), onOpen = {}, onStaff = { opened++ }) }
        rule.waitUntil(5_000) { exists("home-staff") }
        assertTrue(shown(hebrew(K.STAFF_TITLE)))
        assertTrue("the card replaces the coming-soon line", !shown(hebrew(K.TABS_COMING_SOON)))
        rule.onNodeWithTag("home-staff").performClick()
        assertEquals(1, opened)
        assertEquals(0, fake.requests.size)
    }

    @Test fun `a role without staff admin has no Staff card`() {
        val me = RequestFixtures.me(ActingRole.fitness_manager, "s1", "appointments.manage_workouts")
        rule.setOmni { HomeScreen(HomeViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.fitness_manager, me)), onOpen = {}) }
        rule.waitForIdle()
        assertTrue(!exists("home-staff"))
    }

    // Desk approvals (P2): the card shows by the members.desk_verify permission, never by role name.
    @Test fun `home-desk shows only with members desk_verify and opens the desk`() {
        val me = RequestFixtures.me(ActingRole.receptionist, "s2", "members.desk_verify")
        var opened = 0
        rule.setOmni { HomeScreen(HomeViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.receptionist, me)), onOpen = {}, onDesk = { opened++ }) }
        rule.waitUntil(5_000) { exists("home-desk") }
        assertTrue(shown(hebrew(K.DESK_TITLE)))
        assertTrue("the card replaces the coming-soon line", !shown(hebrew(K.TABS_COMING_SOON)))
        rule.onNodeWithTag("home-desk").performClick()
        assertEquals(1, opened)
        assertEquals(0, fake.requests.size)
    }

    @Test fun `a role without desk_verify has no desk card`() {
        val me = RequestFixtures.me(ActingRole.fitness_manager, "s1", "appointments.manage_workouts")
        rule.setOmni { HomeScreen(HomeViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.fitness_manager, me)), onOpen = {}) }
        rule.waitForIdle()
        assertTrue(!exists("home-desk"))
        assertTrue("every staff role has the Members card, so no coming-soon line (D417)", !shown(hebrew(K.TABS_COMING_SOON)))
    }

    @Test fun `a trainer's Home has no Sales card`() {
        fake.on("GET", "/branches/b1/me/card", card)
        fake.on("GET", "/branches/b1/appointments", page(listOf(MemberFixtures.appointment("a1"))))
        rule.setOmni {
            HomeScreen(HomeViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.trainer, trainerMe)), onOpen = {})
        }
        rule.waitUntil(5_000) { exists("next-appointment") }
        assertTrue(!exists("home-sales"))
    }

    @Test fun `a member's Home has no Sales card`() {
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        rule.setOmni { HomeScreen(vm(ActingRole.member), onOpen = {}) }
        rule.waitUntil(5_000) { shown(hebrew(K.APPOINTMENTS_EMPTY_UPCOMING)) }
        assertTrue(!exists("home-sales"))
    }

    @Test fun `a role with no request permission keeps today's Home and reads no requests`() {
        homeWith(ActingRole.manager, MemberFixtures.me)
        rule.waitForIdle()
        assertTrue(exists("home-members"))
        assertTrue(!shown(hebrew(K.TABS_COMING_SOON)))
        assertTrue(!exists("requests-section"))
        assertEquals(0, fake.requests.size)
    }

    // Members card (D417): every staff role, never a member; after the next/New tour cards, before requests and Sales.
    // Unclipped: a card the cards above push out of the page still has its place in the order.
    private fun top(tag: String) = rule.onNodeWithTag(tag).getUnclippedBoundsInRoot().top

    private fun showsMembersFor(role: ActingRole) {
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        fake.on("GET", "/branches/b1/me/card", card)
        rule.setOmni { HomeScreen(HomeViewModel(fake.api, ActingContext(fake.api, "b1", role, RequestFixtures.me(role, "s1"))), onOpen = {}) }
        rule.waitUntil(5_000) { exists("home-members") }
        assertTrue(shown(hebrew(K.MEMBERS_TITLE)))
    }

    @Test fun `home-members shows for a trainer`() = showsMembersFor(ActingRole.trainer)
    @Test fun `home-members shows for a consultant`() = showsMembersFor(ActingRole.consultant)
    @Test fun `home-members shows for a receptionist`() = showsMembersFor(ActingRole.receptionist)
    @Test fun `home-members shows for a manager`() = showsMembersFor(ActingRole.manager)

    @Test fun `home-members runs onMembers`() {
        var opened = 0
        rule.setOmni { HomeScreen(HomeViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.receptionist, RequestFixtures.me(ActingRole.receptionist, "s2"))), onOpen = {}, onMembers = { opened++ }) }
        rule.waitUntil(5_000) { exists("home-members") }
        rule.onNodeWithTag("home-members").performClick()
        assertEquals(1, opened)
    }

    @Test fun `a member's Home has no Members card`() {
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        rule.setOmni { HomeScreen(vm(ActingRole.member), onOpen = {}) }
        rule.waitUntil(5_000) { shown(hebrew(K.APPOINTMENTS_EMPTY_UPCOMING)) }
        assertTrue(!exists("home-members"))
    }

    @Test fun `on a manager's Home the Members card is below New appointment and above Sales`() {
        types("trainer_session", "consultant_meeting")
        val me = RequestFixtures.me(
            ActingRole.manager, "s1", "appointments.manage_workouts", "tours.read", "tours.manage",
            "requests.decide_free_workout", "reports.branch_totals", "price_list.read", "history.read_counts",
        )
        homeWith(ActingRole.manager, me)
        rule.waitUntil(5_000) { exists("home-new-appointment") && exists("home-sales") && exists("home-members") }
        assertTrue(top("home-members") > top("home-new-appointment"))
        assertTrue(top("home-members") < top("home-sales"))
    }

    @Test fun `on a trainer's Home the Members card is below the next appointment`() {
        fake.on("GET", "/branches/b1/me/card", card)
        fake.on("GET", "/branches/b1/appointments", page(listOf(MemberFixtures.appointment("a1"))))
        homeWith(ActingRole.trainer, trainerMe)
        rule.waitUntil(5_000) { exists("next-appointment") && exists("home-members") }
        assertTrue(top("home-members") > top("next-appointment"))
    }
}
