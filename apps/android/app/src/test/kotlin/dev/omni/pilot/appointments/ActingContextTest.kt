package dev.omni.pilot.appointments

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.MeFixtures
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ActingContextTest {
    private val fake = FakeApi()
    private val cardPath = "/branches/b1/me/card"
    private val card = Answer.ok(
        """{"card":{"staff_id":"s1","display_name":"Noa","roles":["trainer"],"bio":null,"photo":null,"background":null,""" +
            """"certificates":[],"social_links":[],"phone":null,"version":0}}""",
    )
    private val me: Me = OmniJson.json.decodeFromString(Me.serializer(), MeFixtures.withAdmission("admitted"))

    private fun context(role: ActingRole, branch: String = "b1") = ActingContext(fake.api, branch, role, me)

    @Test fun `a member's id comes from me`() {
        assertEquals("m1", context(ActingRole.member).memberId)
        assertNull("another branch has no member id", context(ActingRole.member, branch = "other").memberId)
    }

    @Test fun `a trainer's own staff id is read once`() = runBlocking {
        fake.on("GET", cardPath, card)
        val ctx = context(ActingRole.trainer)
        assertEquals("s1", ctx.ownStaffId())
        assertEquals("s1", ctx.ownStaffId())
        assertEquals("the name comes from the same read", "Noa", ctx.ownName())
        assertEquals(1, fake.requestsTo("GET", cardPath).size)
        assertEquals("trainer", fake.requestsTo("GET", cardPath).single().headers["x-acting-role"])
    }

    private fun meWithStaff(id: String = "s1"): Me = me.copy(branches = me.branches.map { it.copy(staff_id = id) })

    @Test fun `ownStaffId uses me's staff_id and reads no card`() = runBlocking {
        fake.on("GET", cardPath, card)
        assertEquals("s7", ActingContext(fake.api, "b1", ActingRole.trainer, meWithStaff("s7")).ownStaffId())
        assertEquals("s7", ActingContext(fake.api, "b1", ActingRole.consultant, meWithStaff("s7")).ownStaffId())
        assertEquals(0, fake.requestsTo("GET", cardPath).size)
    }

    @Test fun `without staff_id in me the card is read once`() = runBlocking {
        fake.on("GET", cardPath, card)
        val ctx = context(ActingRole.trainer)
        assertEquals("s1", ctx.ownStaffId())
        assertEquals("s1", ctx.ownStaffId())
        assertEquals(1, fake.requestsTo("GET", cardPath).size)
    }

    @Test fun `a member or receptionist role gets null and no call`() = runBlocking {
        fake.on("GET", cardPath, card)
        assertNull(ActingContext(fake.api, "b1", ActingRole.member, meWithStaff()).ownStaffId())
        assertNull(ActingContext(fake.api, "b1", ActingRole.receptionist, meWithStaff()).ownStaffId())
        assertEquals(0, fake.requestsTo("GET", cardPath).size)
    }

    @Test fun `a receptionist has no own staff id and makes no card call`() = runBlocking {
        fake.on("GET", cardPath, card)
        assertNull(context(ActingRole.receptionist).ownStaffId())
        assertNull(context(ActingRole.manager).ownStaffId())
        assertNull(context(ActingRole.member).ownStaffId())
        assertEquals(0, fake.requestsTo("GET", cardPath).size)
    }

    @Test fun `a consultant without a card has no own staff id`() = runBlocking {
        // The fake answers 404 NOT_FOUND for an unprogrammed route.
        val ctx = context(ActingRole.consultant)
        assertNull(ctx.ownStaffId())
        assertNull(ctx.ownStaffId())
        assertNull(ctx.ownName())
        assertEquals("a missing card is remembered too", 1, fake.requestsTo("GET", cardPath).size)
    }

    // Credit requests (plan 34): the own staff id and the request powers come straight from /me.
    @Test fun `the staff id comes from me`() {
        val withStaff = me.copy(branches = me.branches.map { it.copy(staff_id = "s9") })
        assertEquals("s9", ActingContext(fake.api, "b1", ActingRole.manager, withStaff).staffId)
        assertNull("another branch has none", ActingContext(fake.api, "other", ActingRole.manager, withStaff).staffId)
        assertNull(context(ActingRole.manager).staffId)
    }

    @Test fun `a vice manager has decide free workout and not decide no charge`() {
        val vice = dev.omni.pilot.requests.RequestFixtures.me(
            ActingRole.vice_manager, "s2", "requests.decide_free_workout", "credits.grant_free_workout", "credits.request_no_charge",
        )
        val powers = ActingContext(fake.api, "b1", ActingRole.vice_manager, vice).powers
        assertEquals(true, powers.decideFree)
        assertEquals(false, powers.decideNoCharge)
        assertEquals(true, powers.giveFree)
        assertEquals(true, powers.requestNoCharge)
    }

    @Test fun `a missing role_permissions list gives no request power`() {
        val powers = context(ActingRole.manager).powers
        assertEquals(dev.omni.pilot.requests.RequestPowers(false, false, false, false, false, false), powers)
        assertEquals(false, powers.sees)
    }

    // Sales (plan 35): the powers come straight from the acting role's permission list in /me.
    @Test fun `a receptionist's sales powers are prices, history and amounts`() {
        val me = dev.omni.pilot.requests.RequestFixtures.me(ActingRole.receptionist, "s2", "price_list.read", "history.read_counts", "history.read_amounts")
        val sales = ActingContext(fake.api, "b1", ActingRole.receptionist, me).sales
        assertEquals(dev.omni.pilot.sales.SalesPowers(seesTotals = false, seesPrices = true, editsPrices = false, seesHistory = true, seesAmounts = true), sales)
        assertEquals(true, sales.sees)
    }

    @Test fun `only the acting role's list counts for sales`() {
        // The account also holds a manager grant, but the acting role is a trainer.
        val both = dev.omni.pilot.appointments.member.MemberFixtures.me.let { m ->
            m.copy(branches = m.branches.map {
                it.copy(role_permissions = listOf(
                    dev.omni.pilot.api.model.MeBranchRolePermission("manager", listOf("reports.branch_totals", "price_list.edit")),
                    dev.omni.pilot.api.model.MeBranchRolePermission("trainer", listOf("history.read_counts")),
                ))
            })
        }
        val sales = ActingContext(fake.api, "b1", ActingRole.trainer, both).sales
        assertEquals(dev.omni.pilot.sales.SalesPowers(false, false, false, true, false), sales)
        assertEquals(false, sales.sees)
    }

    @Test fun `a missing role_permissions list gives no sales power`() {
        val sales = context(ActingRole.manager).sales
        assertEquals(dev.omni.pilot.sales.SalesPowers(false, false, false, false, false), sales)
        assertEquals(false, sales.sees)
    }
}
