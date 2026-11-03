package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import java.time.LocalDate
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AddPackageModelTest {
    private val fake = FakeApi()
    private val path = "/branches/b1/members/m1/packages"
    private val today = LocalDate.of(2026, 10, 30)
    private var conflicts = 0

    private fun created(member: String = MemberPageFixtures.json()) =
        Answer.ok("""{"package":${MemberPageFixtures.packageJson()},"member":$member}""")

    private fun model(
        member: () -> Member = { MemberPageFixtures.member() },
        kind: String = "personal",
        trainers: List<Provider> = emptyList(),
        role: ActingRole = ActingRole.manager,
        permissions: Array<String> = arrayOf("members.couples", "packages.sell"),
    ) = AddPackageModel(
        fake.api, ActingContext(fake.api, "b1", role, MemberFixtures.meAllowing(role, *permissions)), appScope(), member, kind, trainers, { conflicts++; true }, today = today,
    )

    private fun body(i: Int = 0): JsonObject = Json.parseToJsonElement(fake.requestsTo("POST", path)[i].body).jsonObject

    private fun key(i: Int) = fake.requestsTo("POST", path)[i].headers["idempotency-key"]

    private fun trainer(id: String) = OmniJson.json.decodeFromString(
        Provider.serializer(),
        """{"id":"$id","display_name":"T$id","provider_profiles":[{"id":"pp$id","branch_id":"b1","kind":"trainer","enabled":true}]}""",
    )

    @Test fun `add package sends agorot and the default expiry`() = runBlocking {
        fake.on("POST", path, created())
        val m = model(kind = "counselling")
        assertEquals(LocalDate.of(2027, 10, 30), m.state.value.expiry)
        m.setCount("12")
        m.setPrice("99,5")
        assertTrue(m.confirm())
        val b = body()
        assertEquals("counselling", b["kind"]!!.jsonPrimitive.content)
        assertEquals("12", b["count"]!!.jsonPrimitive.content)
        assertEquals("2027-10-30", b["expires_on"]!!.jsonPrimitive.content)
        assertEquals("9950", b["price_per_workout_minor"]!!.jsonPrimitive.content)
        assertEquals("1", b["expected_member_version"]!!.jsonPrimitive.content)
        assertFalse(b.containsKey("first_trainer_staff_id"))
    }

    @Test fun `no expiry leaves the date out`() = runBlocking {
        fake.on("POST", path, created())
        val m = model(kind = "counselling")
        m.setCount("5")
        m.setNoExpiry(true)
        assertTrue(m.confirm())
        assertFalse(body().containsKey("expires_on"))
        assertFalse(body().containsKey("price_per_workout_minor"))
    }

    @Test fun `a missing count shows the line and sends nothing`() = runBlocking {
        val m = model(kind = "counselling")
        assertFalse(m.confirm())
        assertTrue(m.state.value.countError)
        m.setCount("201")
        assertFalse(m.confirm())
        assertTrue(m.state.value.countError)
        m.setCount("5")
        assertFalse(m.state.value.countError)
        m.setPrice("1.234")
        assertFalse(m.confirm())
        assertTrue(m.state.value.priceError)
        assertTrue(fake.requestsTo("POST", path).isEmpty())
    }

    @Test fun `count keeps digits only and four characters`() {
        val m = model()
        m.setCount("1a2b3c4d5")
        assertEquals("1234", m.state.value.count)
    }

    @Test fun `a member without a trainer must pick one, which is sent as first_trainer_staff_id`() = runBlocking {
        fake.on("POST", path, created())
        fake.on("GET", pricePath, priceList(Triple("p1", "personal", 120000)))
        val m = model(member = { MemberPageFixtures.member(trainer = null) }, trainers = listOf(trainer("s9")))
        m.loadPrices()
        m.pickPrice("p1")
        assertFalse(m.confirm())
        assertTrue(m.state.value.trainerError)
        assertTrue(fake.requestsTo("POST", path).isEmpty())
        m.pickTrainer("s9")
        assertFalse(m.state.value.trainerError)
        assertTrue(m.confirm())
        assertEquals("s9", body()["first_trainer_staff_id"]!!.jsonPrimitive.content)
    }

    @Test fun `a trainer is not sent for counselling`() = runBlocking {
        fake.on("POST", path, created())
        val m = model(kind = "counselling", member = { MemberPageFixtures.member(trainer = null) })
        m.setCount("2")
        m.pickTrainer("s9")
        assertTrue(m.confirm())
        assertFalse(body().containsKey("first_trainer_staff_id"))
        assertEquals("counselling", body()["kind"]!!.jsonPrimitive.content)
    }

    @Test fun `a couples package sends the couples kind and marks both members changed`() = runBlocking {
        fake.on("POST", path, created())
        val heard = mutableListOf<String>()
        val job = launch(start = CoroutineStart.UNDISPATCHED) { MemberChanges.events.collect { heard += it } }
        try {
            fake.on("GET", pricePath, priceList(Triple("c1", "couples", 200000)))
            val m = model(member = { MemberPageFixtures.member(partner = "m2" to "Lior") })
            m.loadPrices()
            m.setKind("couples")
            m.pickPrice("c1")
            assertTrue(m.confirm())
            awaitUntil { heard.size >= 2 }
            assertEquals("couples", body()["kind"]!!.jsonPrimitive.content)
            assertEquals(setOf("m1", "m2"), heard.toSet())
        } finally {
            job.cancel()
        }
    }

    private fun partner(version: Int = 4): Member =
        OmniJson.json.decodeFromString(Member.serializer(), MemberPageFixtures.json(id = "m2", name = "Lior", version = version))

    private fun couplesSale(member: () -> Member = { MemberPageFixtures.member() }): AddPackageModel {
        fake.on("GET", pricePath, priceList(Triple("p1", "personal", 120000), Triple("c1", "couples", 200000)))
        val m = model(member = member)
        runBlocking { m.loadPrices() }
        m.setKind("couples")
        m.pickPrice("c1")
        return m
    }

    @Test fun `couples is offered to an unlinked member with a trainer when the role has members-couples`() {
        assertTrue(model().canCouples)
        assertFalse("no trainer to share", model(member = { MemberPageFixtures.member(trainer = null) }).canCouples)
        assertFalse("the role lacks members.couples", model(role = ActingRole.receptionist, permissions = arrayOf("packages.sell")).canCouples)
        assertTrue(model(member = { MemberPageFixtures.member(partner = "m2" to "Lior") }).canCouples)
        assertFalse(
            "a live partner does not replace the permission",
            model(member = { MemberPageFixtures.member(partner = "m2" to "Lior") }, permissions = arrayOf("packages.sell")).canCouples,
        )
        assertFalse("only from the personal block", model(kind = "counselling").canCouples)
    }

    @Test fun `an expired unlinked member gets no couples option, a linked one keeps it`() {
        assertFalse(model(member = { MemberPageFixtures.member(active = true, bookable = false) }).canCouples)
        assertTrue(model(member = { MemberPageFixtures.member(active = true, bookable = false, partner = "m2" to "Lior") }).canCouples)
    }

    @Test fun `a held link sale is not sent without its window after the window was closed`() = runBlocking {
        fake.on("POST", path, Answer.NetworkFailure, created())
        val m = couplesSale()
        m.pickPartner(partner())
        m.confirm()
        assertTrue(m.state.value.linkWindow)
        assertFalse("a dropped connection", m.confirm())
        assertEquals(1, fake.requestsTo("POST", path).size)
        m.dismissLinkWindow()
        assertFalse(m.state.value.linkWindow)
        assertFalse("the main press opens the window again", m.confirm())
        assertTrue(m.state.value.linkWindow)
        assertEquals("nothing was sent", 1, fake.requestsTo("POST", path).size)
        assertTrue(m.confirm())
        assertEquals(2, fake.requestsTo("POST", path).size)
        assertEquals("the same key", key(0), key(1))
    }

    @Test fun `a couples sale without a partner needs a pick and sends nothing`() = runBlocking {
        val m = couplesSale()
        assertFalse(m.confirm())
        assertTrue(m.state.value.partnerError)
        assertFalse(m.state.value.linkWindow)
        assertTrue(fake.requestsTo("POST", path).isEmpty())
        m.pickPartner(partner())
        assertFalse("a pick clears the line", m.state.value.partnerError)
        assertEquals("m2", m.state.value.partner?.id)
    }

    @Test fun `a press with a partner opens the link window, and confirming sends the partner and its version`() = runBlocking {
        fake.on("POST", path, created())
        val heard = mutableListOf<String>()
        val job = launch(start = CoroutineStart.UNDISPATCHED) { MemberChanges.events.collect { heard += it } }
        try {
            val m = couplesSale()
            m.pickPartner(partner(version = 4))
            assertFalse("the first press only opens the window", m.confirm())
            assertTrue(m.state.value.linkWindow)
            assertTrue(fake.requestsTo("POST", path).isEmpty())
            assertTrue(m.confirm())
            val b = body()
            assertEquals("couples", b["kind"]!!.jsonPrimitive.content)
            assertEquals("m2", b["partner_member_id"]!!.jsonPrimitive.content)
            assertEquals("4", b["expected_partner_version"]!!.jsonPrimitive.content)
            assertEquals("1", b["expected_member_version"]!!.jsonPrimitive.content)
            awaitUntil { heard.size >= 2 }
            assertEquals(setOf("m1", "m2"), heard.toSet())
        } finally {
            job.cancel()
        }
    }

    @Test fun `closing the link window sends nothing, and a retry after a dropped connection keeps the key`() = runBlocking {
        fake.on("POST", path, Answer.NetworkFailure, created())
        val m = couplesSale()
        m.pickPartner(partner())
        m.confirm()
        m.dismissLinkWindow()
        assertFalse(m.state.value.linkWindow)
        assertTrue(fake.requestsTo("POST", path).isEmpty())
        m.confirm()
        assertTrue(m.state.value.linkWindow)
        assertFalse("a dropped connection", m.confirm())
        assertTrue(m.state.value.linkWindow)
        assertTrue(m.confirm())
        assertEquals(key(0), key(1))
    }

    @Test fun `MEMBER_ALREADY_LINKED shows in the window and reads the page again`() = runBlocking {
        fake.on("POST", path, Answer.problem(409, "MEMBER_ALREADY_LINKED"))
        val m = couplesSale()
        m.pickPartner(partner())
        m.confirm()
        assertFalse(m.confirm())
        assertEquals("MEMBER_ALREADY_LINKED", m.state.value.error)
        assertTrue(m.state.value.linkWindow)
        assertEquals(1, conflicts)
    }

    @Test fun `a linked member's couples sale sends no partner and opens no window`() = runBlocking {
        fake.on("POST", path, created())
        val m = couplesSale { MemberPageFixtures.member(partner = "m2" to "Lior") }
        assertTrue(m.confirm())
        assertFalse(m.state.value.linkWindow)
        assertFalse(body().containsKey("partner_member_id"))
        assertFalse(body().containsKey("expected_partner_version"))
    }

    @Test fun `a personal sale sends no partner even if one was picked before`() = runBlocking {
        fake.on("POST", path, created())
        val m = couplesSale()
        m.pickPartner(partner())
        m.setKind("personal")
        m.pickPrice("p1")
        assertTrue(m.confirm())
        assertFalse(m.state.value.linkWindow)
        assertEquals("personal", body()["kind"]!!.jsonPrimitive.content)
        assertFalse(body().containsKey("partner_member_id"))
    }

    @Test fun `version conflict reloads and keeps the input`() = runBlocking {
        var version = 1
        fake.on("POST", path, Answer.problem(409, "VERSION_CONFLICT"), created())
        val m = model(kind = "counselling", member = { MemberPageFixtures.member(version = version) })
        m.setCount("7")
        m.setPrice("50")
        assertFalse(m.confirm())
        assertEquals(1, conflicts)
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        assertEquals("7", m.state.value.count)
        assertEquals("50", m.state.value.price)
        version = 2
        assertTrue(m.confirm())
        assertEquals("2", body(1)["expected_member_version"]!!.jsonPrimitive.content)
        assertNotEquals(key(0), key(1))
        assertNull(m.state.value.error)
    }

    @Test fun `a dropped connection retries with the same key, a changed count with a new one`() = runBlocking {
        fake.on("POST", path, Answer.NetworkFailure, Answer.NetworkFailure, created())
        val m = model(kind = "counselling")
        m.setCount("7")
        assertFalse(m.confirm())
        assertFalse(m.confirm())
        assertEquals(key(0), key(1))
        m.setCount("8")
        assertTrue(m.confirm())
        assertNotEquals(key(0), key(2))
    }

    @Test fun `expiry steps stay on or after today`() {
        val m = model()
        repeat(40) { m.stepExpiry(0, -1) }
        assertEquals(today, m.state.value.expiry)
        m.stepExpiry(1, 0)
        assertEquals(today.plusWeeks(1), m.state.value.expiry)
    }

    private val pricePath = "/branches/b1/price-list"

    private fun priceList(vararg entries: Triple<String, String, Int>) = Answer.ok(
        """{"prices":[""" + entries.joinToString(",") { (id, kind, minor) ->
            """{"price_id":"$id","kind":"$kind","size":12,"level":2,"price_minor":$minor,"version":1}"""
        } + "]}",
    )

    @Test fun `the model loads the price list and filters it by kind`() = runBlocking {
        fake.on("GET", pricePath, priceList(Triple("p1", "personal", 120000), Triple("c1", "couples", 200000)))
        val m = model(member = { MemberPageFixtures.member(partner = "m2" to "Lior") })
        m.loadPrices()
        assertEquals(listOf("p1"), m.state.value.kindPrices!!.map { it.price_id })
        m.setKind("couples")
        assertEquals(listOf("c1"), m.state.value.kindPrices!!.map { it.price_id })
    }

    @Test fun `a personal package sends price_id and no count or unit price`() = runBlocking {
        fake.on("GET", pricePath, priceList(Triple("p1", "personal", 120000)))
        fake.on("POST", path, created())
        val m = model()
        m.loadPrices()
        m.pickPrice("p1")
        assertTrue(m.confirm())
        val b = body()
        assertEquals("p1", b["price_id"]!!.jsonPrimitive.content)
        assertFalse(b.containsKey("count"))
        assertFalse(b.containsKey("price_per_workout_minor"))
    }

    @Test fun `a couples entry sends its price_id and switching kind clears the pick`() = runBlocking {
        fake.on("GET", pricePath, priceList(Triple("p1", "personal", 120000), Triple("c1", "couples", 200000)))
        fake.on("POST", path, created())
        val m = model(member = { MemberPageFixtures.member(partner = "m2" to "Lior") })
        m.loadPrices()
        m.pickPrice("p1")
        m.setKind("couples")
        assertNull(m.state.value.priceId)
        assertFalse(m.confirm())
        assertTrue(m.state.value.priceChoiceError)
        m.pickPrice("c1")
        assertTrue(m.confirm())
        assertEquals("couples", body()["kind"]!!.jsonPrimitive.content)
        assertEquals("c1", body()["price_id"]!!.jsonPrimitive.content)
    }

    @Test fun `an empty list for the kind blocks submit`() = runBlocking {
        fake.on("GET", pricePath, priceList(Triple("c1", "couples", 200000)))
        val m = model()
        m.loadPrices()
        assertEquals(emptyList<String>(), m.state.value.kindPrices!!.map { it.price_id })
        assertFalse(m.confirm())
        assertTrue(fake.requestsTo("POST", path).isEmpty())
    }

    @Test fun `a failed load shows the error and blocks submit`() = runBlocking {
        fake.on("GET", pricePath, Answer.problem(500, "INTERNAL"))
        val m = model()
        m.loadPrices()
        assertTrue(m.state.value.error != null)
        assertFalse(m.confirm())
    }
}
