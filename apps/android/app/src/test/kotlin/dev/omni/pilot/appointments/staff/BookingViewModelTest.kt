package dev.omni.pilot.appointments.staff

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.member.MemberFixtures.query
import dev.omni.pilot.appointments.member.MemberFixtures.start
import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.appointments.staff.StaffFixtures.providerJson
import dev.omni.pilot.appointments.staff.StaffFixtures.typeJson
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import java.time.LocalDate
import java.time.Instant
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BookingViewModelTest {
    private val fake = FakeApi()
    private val availability = "/branches/b1/availability"
    private val book = "/branches/b1/appointments"
    private val members = "/branches/b1/members"

    private val today = LocalDate.of(2026, 11, 1)
    private val monday = LocalDate.of(2026, 11, 2)

    // 09:00 and 10:00 on Monday 2 November (UTC+2).
    private val mon9 = "2026-11-02T07:00:00.000Z"
    private val mon10 = "2026-11-02T08:00:00.000Z"

    private fun memberJson(
        id: String = "m1",
        name: String = "Dana",
        trainer: String? = "s1",
        credit: Int? = 3,
        counselling: Int? = null,
        consultant: String? = null,
        bookable: Boolean = true,
        partner: String? = null,
        couplesCredit: Int? = null,
        partnerCouples: Int? = null,
        expiredUnused: Int = 0,
    ): String {
        fun credit(n: Int?, expired: Int = 0) = n?.let { """{"available":$it,"expired_unused":$expired,"override_consumptions":0,"bought":${it > 0 || expired > 0}}""" } ?: "null"
        return """{"id":"$id","branch_id":"b1","display_name":"$name","form_of_address":null,"phone_e164":"+972501234567","active":true,
            |"membership_expires_on":null,"membership_current":true,"bookable":$bookable,"admission_state":"admitted",
            |"assigned_trainer":${trainer?.let { """{"staff_id":"$it","display_name":"Noa"}""" } ?: "null"},
            |"credit":${credit(credit, expiredUnused)},"couples_credit":${credit(couplesCredit)},"counselling_credit":${credit(counselling)},
            |"assigned_consultant":${consultant?.let { """{"staff_id":"$it","display_name":"Gal"}""" } ?: "null"},
            |"couple_id":${partner?.let { "\"cp1\"" } ?: "null"},"partner":${partner?.let { """{"member_id":"m2","display_name":"$it"${partnerCouples?.let { n -> ""","couples_available":$n""" } ?: ""}}""" } ?: "null"},"version":1}""".trimMargin().replace("\n", "")
    }

    private fun member(
        id: String = "m1",
        trainer: String? = "s1",
        credit: Int? = 3,
        counselling: Int? = null,
        consultant: String? = null,
        partner: String? = null,
        couplesCredit: Int? = null,
        partnerCouples: Int? = null,
        expiredUnused: Int = 0,
    ): Member = OmniJson.json.decodeFromString(
        Member.serializer(),
        memberJson(id, "Dana", trainer, credit, counselling, consultant, partner = partner, couplesCredit = couplesCredit, partnerCouples = partnerCouples, expiredUnused = expiredUnused),
    )

    /** Providers, types, members and the same two Monday starts for every availability question. */
    private fun program(f: FakeApi = fake, starts: List<String> = listOf(start(mon9), start(mon10))) {
        f.on("GET", "/branches/b1/providers", page(listOf(providerJson("s1", "trainer", "Noa"), providerJson("c1", "consultant", "Gal"), providerJson("s2", "trainer", "Ron"))))
        f.on(
            "GET", "/branches/b1/appointment-types",
            page(listOf(typeJson("t1", "trainer_session"), typeJson("t2", "consultant_meeting"), typeJson("t3", "couples_session"))),
        )
        f.on("GET", availability, Answer.ok(MemberFixtures.availability(starts)))
        f.on("GET", members, page(listOf(memberJson())))
        f.on("GET", "/branches/b1/me/card", Answer.ok(StaffFixtures.cardOk))
    }

    private fun vm(
        f: FakeApi = fake,
        role: ActingRole = ActingRole.manager,
        args: BookArgs = BookArgs(provider = "s1"),
        keys: Iterator<String> = generateSequence(1) { it + 1 }.map { "key-$it" }.iterator(),
    ) = BookingViewModel(
        f.api, ActingContext(f.api, "b1", role, MemberFixtures.meStaff(role)), args,
        scope = appScope(), newKey = { keys.next() }, today = { today }, debounceMs = 0,
    )

    private fun postKeys(f: FakeApi = fake) = f.requestsTo("POST", book).map { it.headers["idempotency-key"] }

    /** A loaded model with a member and the 09:00 time chosen and the confirm window open. */
    private suspend fun ready(vm: BookingViewModel, m: Member = member()): BookingViewModel {
        vm.load()
        vm.pickMember(m)
        vm.choose(vm.state.value.starts.getValue(monday).first())
        vm.openConfirm()
        return vm
    }

    private val overlapExtra = """"overlap_confirmation":"tok-1","conflicts":[{"appointment_id":"x1","starts_at":"2026-11-02T07:00:00Z","ends_at":"2026-11-02T08:00:00Z"}]"""

    @Test fun `a trainer books as themselves under their own card's name`() = runBlocking {
        program()
        val vm = vm(role = ActingRole.trainer)
        vm.load()
        // The confirm window says "with <trainer>"; the locked provider carries the name from the trainer's own card.
        assertEquals("s1", vm.state.value.provider?.id)
        assertEquals("Noa", vm.state.value.provider?.display_name)
        assertEquals(0, fake.requestsTo("GET", "/branches/b1/providers").size)
    }

    @Test fun `a trainer session searches only the trainer's trainees`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        val s = vm.state.value
        assertEquals("s1", s.provider?.id)
        assertEquals("t1", s.type?.id)
        assertEquals("every bookable type is listed, not only the provider's", listOf("t1", "t3", "t2"), s.types.map { it.id })
        vm.search("da")
        val q = query(fake.requestsTo("GET", members).last().query)
        assertEquals("s1", q["assigned_trainer_id"])
        assertEquals("da", q["search"])
        assertEquals(listOf("m1"), vm.state.value.results.map { it.id })
        // A consultant meeting takes any member: no trainer filter.
        vm.setType("t2")
        assertEquals("c1", vm.state.value.provider?.id)
        vm.search("da")
        assertFalse(query(fake.requestsTo("GET", members).last().query).containsKey("assigned_trainer_id"))
    }

    @Test fun `typing sends one search after the pause`() = runBlocking {
        program()
        val slow = BookingViewModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meStaff(ActingRole.manager)), BookArgs(provider = "s1"), appScope(), debounceMs = 150,
        )
        slow.load()
        val before = fake.requestsTo("GET", members).size
        val a = async(Dispatchers.Default) { slow.search("d") }
        delay(40)
        val b = async(Dispatchers.Default) { slow.search("da") }
        awaitAll(a, b)
        val asked = fake.requestsTo("GET", members).drop(before)
        assertEquals(1, asked.size)
        assertEquals("da", query(asked.single().query)["search"])
    }

    @Test fun `availability includes member_id once a member is picked`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        val first = query(fake.requestsTo("GET", availability).single().query)
        assertEquals("s1", first["provider_staff_id"])
        assertEquals("t1", first["appointment_type_id"])
        assertEquals("2026-10-31T22:00:00Z", first["from"])
        assertEquals("2026-11-07T22:00:00Z", first["to"])
        assertFalse("provider-only before a member is picked", first.containsKey("member_id"))
        vm.pickMember(member())
        val asked = fake.requestsTo("GET", availability).map { query(it.query) }
        assertEquals(2, asked.size)
        assertEquals("m1", asked.last()["member_id"])
        assertEquals("Dana", vm.state.value.member?.display_name)
        assertEquals(3, vm.state.value.credit?.available)
    }

    @Test fun `a preset day, start and provider are selected`() = runBlocking {
        program()
        val vm = vm(args = BookArgs(monday, "2026-11-02T08:00:00Z", "s2"))
        vm.load()
        val s = vm.state.value
        assertEquals("s2", s.provider?.id)
        assertEquals(monday, s.day)
        // The preset is an instant; the server's start may spell it with milliseconds.
        assertEquals(mon10, s.chosen?.starts_at)
        assertEquals(Instant.parse("2026-11-02T08:00:00Z"), Instant.parse(s.chosen?.starts_at))
    }

    @Test fun `a preset of 10-00 with 10-30 and 11-00 offered selects 10-30`() = runBlocking {
        program(starts = listOf(start("2026-11-02T08:30:00.000Z"), start("2026-11-02T09:00:00.000Z")))
        val vm = vm(args = BookArgs(monday, "2026-11-02T08:00:00Z", "s1"))
        vm.load()
        assertEquals("2026-11-02T08:30:00.000Z", vm.state.value.chosen?.starts_at)
    }

    @Test fun `a preset that is offered selects itself`() = runBlocking {
        program(starts = listOf(start("2026-11-02T08:00:00.000Z"), start("2026-11-02T08:30:00.000Z")))
        val vm = vm(args = BookArgs(monday, "2026-11-02T08:00:00Z", "s1"))
        vm.load()
        assertEquals("2026-11-02T08:00:00.000Z", vm.state.value.chosen?.starts_at)
    }

    @Test fun `a preset with no offered start in its hour selects nothing`() = runBlocking {
        program(starts = listOf(start(mon9), start("2026-11-02T09:00:00.000Z")))
        val vm = vm(args = BookArgs(monday, "2026-11-02T08:00:00Z", "s1"))
        vm.load()
        assertNull(vm.state.value.chosen)
    }

    @Test fun `overlap asks and resends with the token`() = runBlocking {
        program()
        fake.on("POST", book, Answer.problem(409, "MEMBER_OVERLAP_CONFIRMATION_REQUIRED", overlapExtra), Answer.ok(MemberFixtures.appointment("a9", mon9)))
        val vm = ready(vm())
        vm.confirm()
        val step = vm.state.value.confirm as ConfirmStep.Overlap
        assertEquals("tok-1", step.token)
        assertEquals(listOf("x1"), step.conflicts.map { it.appointment_id })
        assertNull("the window shows the clash, not an error", vm.state.value.error)
        assertFalse("the first send carries no token", "overlap_confirmation" in fake.requestsTo("POST", book).single().body)
        vm.confirmOverlap()
        val bodies = fake.requestsTo("POST", book).map { it.body }
        assertEquals(2, bodies.size)
        assertTrue(bodies[1], """"overlap_confirmation":"tok-1"""" in bodies[1])
        assertEquals("a9", vm.state.value.done?.id)
        assertNull(vm.state.value.confirm)
    }

    @Test fun `other consultant asks and resends with the flag`() = runBlocking {
        program()
        fake.on(
            "POST", book,
            Answer.problem(409, "CONSULTANT_CONFIRMATION_REQUIRED", """"assigned_consultant":{"staff_id":"c9","display_name":"Gal"}"""),
            Answer.ok(MemberFixtures.appointment("a9", mon9)),
        )
        val vm = ready(vm(args = BookArgs(provider = "c1")), member(trainer = null, credit = null, counselling = 2, consultant = "c9"))
        assertEquals("t2", vm.state.value.type?.id)
        vm.confirm()
        assertEquals(ConfirmStep.OtherConsultant("Gal"), vm.state.value.confirm)
        assertNull(vm.state.value.error)
        assertFalse("other_consultant_confirmed" in fake.requestsTo("POST", book).single().body)
        vm.confirmOtherConsultant()
        val second = fake.requestsTo("POST", book)[1].body
        assertTrue(second, """"other_consultant_confirmed":true""" in second)
        assertEquals("a9", vm.state.value.done?.id)
    }

    @Test fun `a manager at zero credit sees NO_CREDIT and no override`() = runBlocking {
        program()
        // With member_id the server leaves out every time the unfunded member cannot pay; there is no override to fall back on.
        fake.on("GET", availability, Answer.ok(MemberFixtures.availability(emptyList(), bookable = false, reasons = listOf("NO_CREDIT"))))
        val vm = vm()
        vm.load()
        vm.pickMember(member(credit = 0))
        assertEquals("one read, with the member", "m1", fake.requestsTo("GET", availability).map { query(it.query) }.last()["member_id"])
        assertTrue("the manager is not shown the provider's free time", vm.state.value.starts.isEmpty())
        assertEquals(listOf("NO_CREDIT"), vm.state.value.notices)
        assertTrue(fake.requestsTo("POST", book).isEmpty())
    }

    @Test fun `a book body never carries credit_override`() = runBlocking {
        program()
        fake.on("POST", book, Answer.problem(409, "NO_CREDIT"), Answer.ok(MemberFixtures.appointment("a9", mon9)))
        val vm = ready(vm())
        vm.confirm()
        assertEquals("NO_CREDIT", vm.state.value.error)
        assertEquals("no override window for a manager", ConfirmStep.Summary, vm.state.value.confirm)
        vm.confirm()
        fake.requestsTo("POST", book).forEach { assertFalse(it.body, "credit_override" in it.body) }
    }

    @Test fun `a trainee with workouts only in expired packages shows PACKAGE_EXPIRED once and no NO_CREDIT`() = runBlocking {
        program()
        val vm = vm(role = ActingRole.trainer)
        vm.load()
        vm.pickMember(member(credit = 0, expiredUnused = 2))
        assertEquals(listOf(fundingRef("PACKAGE_EXPIRED", false)), vm.state.value.notices)
    }

    @Test fun `a trainer at zero credit sees NO_CREDIT and no override`() = runBlocking {
        program()
        fake.on("POST", book, Answer.problem(409, "NO_CREDIT"))
        val vm = vm(role = ActingRole.trainer)
        vm.load()
        vm.pickMember(member(credit = 0))
        assertEquals("the zero-credit line is NO_CREDIT's message", listOf("NO_CREDIT"), vm.state.value.notices)
        assertNotNull(Strings.errorMessage("NO_CREDIT", StringContext(Lang.he, Form.slash)))
        assertNull("no usable type: none is set and no times are read", vm.state.value.type)
        assertEquals(0, fake.requestsTo("GET", availability).size)
        vm.openConfirm()
        assertNull(vm.state.value.confirm)
        // A count the viewer cannot see never blocks: the server answers, and it is only an error.
        vm.changeMember()
        vm.pickMember(member(credit = null))
        assertEquals("t1", vm.state.value.type?.id)
        vm.choose(vm.state.value.starts.getValue(monday).first())
        vm.openConfirm()
        vm.confirm()
        assertEquals("NO_CREDIT", vm.state.value.error)
        assertEquals("no override window for a trainer", ConfirmStep.Summary, vm.state.value.confirm)
        assertNull(vm.state.value.done)
        fake.requestsTo("POST", book).forEach { assertFalse(it.body, "credit_override" in it.body) }
    }

    @Test fun `slot gone resets the time`() = runBlocking {
        for (code in listOf("SLOT_GONE", "SLOT_UNAVAILABLE", "OUTSIDE_AVAILABILITY")) {
            val f = FakeApi()
            program(f)
            f.on("POST", book, Answer.problem(409, code))
            val vm = ready(vm(f))
            val asked = f.requestsTo("GET", availability).size
            vm.confirm()
            val s = vm.state.value
            assertNull(code, s.chosen)
            assertNull("the window is closed for $code", s.confirm)
            assertEquals(code, s.error)
            assertNull(s.done)
            assertEquals("the times are asked again for $code", asked + 1, f.requestsTo("GET", availability).size)
            assertEquals(1, f.requestsTo("POST", book).size)
            // The next try is a new booking with a key of its own.
            f.on("POST", book, Answer.ok(MemberFixtures.appointment("a9", mon10)))
            vm.choose(vm.state.value.starts.getValue(monday).last())
            vm.openConfirm()
            vm.confirm()
            val keys = postKeys(f)
            assertEquals(2, keys.size)
            assertNotEquals(code, keys[0], keys[1])
        }
    }

    @Test fun `consultant required shows the message`() = runBlocking {
        program()
        fake.on("POST", book, Answer.problem(409, "CONSULTANT_REQUIRED"))
        val vm = ready(vm(args = BookArgs(provider = "c1")), member(trainer = null, credit = null, counselling = 2))
        vm.confirm()
        val s = vm.state.value
        assertEquals("CONSULTANT_REQUIRED", s.error)
        assertNotNull(Strings.errorMessage("CONSULTANT_REQUIRED", StringContext(Lang.he, Form.slash)))
        assertEquals("message only: assignment is plan 28", ConfirmStep.Summary, s.confirm)
        assertNull(s.done)
        assertEquals(1, fake.requestsTo("POST", book).size)
    }

    @Test fun `the overlap resend uses a new key, a network retry the same key`() = runBlocking {
        program()
        fake.on(
            "POST", book,
            Answer.problem(409, "MEMBER_OVERLAP_CONFIRMATION_REQUIRED", overlapExtra),
            Answer.NetworkFailure,
            Answer.ok(MemberFixtures.appointment("a9", mon9)),
        )
        val vm = ready(vm())
        vm.confirm()
        assertTrue(vm.state.value.confirm is ConfirmStep.Overlap)
        vm.confirmOverlap()
        assertEquals("common.networkError", vm.state.value.error)
        assertTrue("the window stays for the retry", vm.state.value.confirm is ConfirmStep.Overlap)
        vm.confirmOverlap()
        val keys = postKeys()
        assertEquals(3, keys.size)
        keys.forEach { assertNotNull(it) }
        assertNotEquals("the resend with the token is a new booking", keys[0], keys[1])
        assertEquals("a network retry reuses the key", keys[1], keys[2])
        val bodies = fake.requestsTo("POST", book).map { it.body }
        assertTrue("overlap_confirmation" !in bodies[0])
        assertTrue("tok-1" in bodies[1] && "tok-1" in bodies[2])
        assertEquals("a9", vm.state.value.done?.id)
    }

    @Test fun `after a 500 the same key goes again, the window stays open and nothing is read again`() = runBlocking {
        program()
        fake.on("POST", book, Answer.problem(500, "INTERNAL"), Answer.ok(MemberFixtures.appointment("a9", mon9)))
        val vm = ready(vm())
        val asked = fake.requestsTo("GET", availability).size
        vm.confirm()
        val s = vm.state.value
        assertEquals("INTERNAL", s.error)
        assertEquals("the window stays open for the retry", ConfirmStep.Summary, s.confirm)
        assertNotNull("the chosen time stays", s.chosen)
        assertEquals(asked, fake.requestsTo("GET", availability).size)
        vm.confirm()
        val keys = postKeys()
        assertEquals(2, keys.size)
        assertEquals(keys[0], keys[1])
        assertEquals("a9", vm.state.value.done?.id)
    }

    @Test fun `after OPERATION_IN_PROGRESS the same key goes again`() = runBlocking {
        program()
        fake.on("POST", book, Answer.problem(409, "OPERATION_IN_PROGRESS"), Answer.ok(MemberFixtures.appointment("a9", mon9)))
        val vm = ready(vm())
        vm.confirm()
        assertEquals(ConfirmStep.Summary, vm.state.value.confirm)
        vm.confirm()
        val keys = postKeys()
        assertEquals(2, keys.size)
        assertEquals(keys[0], keys[1])
    }

    @Test fun `a 500 on the overlap resend keeps the key and the token`() = runBlocking {
        program()
        fake.on(
            "POST", book,
            Answer.problem(409, "MEMBER_OVERLAP_CONFIRMATION_REQUIRED", overlapExtra),
            Answer.problem(502, "BAD_GATEWAY"),
            Answer.ok(MemberFixtures.appointment("a9", mon9)),
        )
        val vm = ready(vm())
        vm.confirm()
        vm.confirmOverlap()
        assertTrue("the window stays for the retry", vm.state.value.confirm is ConfirmStep.Overlap)
        vm.confirmOverlap()
        val keys = postKeys()
        assertNotEquals(keys[0], keys[1])
        assertEquals(keys[1], keys[2])
        assertTrue("tok-1" in fake.requestsTo("POST", book)[2].body)
    }

    @Test fun `a refusal from the server makes the next try a new key`() = runBlocking {
        program()
        fake.on("POST", book, Answer.problem(409, "CONSULTANT_REQUIRED"), Answer.ok(MemberFixtures.appointment("a9", mon9)))
        val vm = ready(vm())
        vm.confirm()
        assertEquals(ConfirmStep.Summary, vm.state.value.confirm)
        vm.confirm()
        val keys = postKeys()
        assertEquals(2, keys.size)
        assertNotEquals(keys[0], keys[1])
    }

    @Test fun `a double tap books once`() = runBlocking {
        program()
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        fake.on("POST", book) {
            entered.countDown()
            release.await(10, TimeUnit.SECONDS)
            Answer.ok(MemberFixtures.appointment("a9", mon9))
        }
        val vm = ready(vm())
        val first = launchConfirm(vm)
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        vm.confirm()
        release.countDown()
        first.join()
        assertEquals(1, fake.requestsTo("POST", book).size)
        assertEquals("a9", vm.state.value.done?.id)
    }


    // ---- a member preset (the member page's Book button)

    private fun presetProgram(member: String) {
        program()
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(member))
        fake.on("GET", "/branches/b1/providers") { r ->
            val all = listOf(providerJson("s1", "trainer", "Noa"), providerJson("c1", "consultant", "Gal"), providerJson("s2", "trainer", "Ron"))
            page(if (query(r.query)["kind"] == "consultant") all.filter { "\"c1\"" in it } else all)
        }
    }

    @Test fun `a member preset picks the member`() = runBlocking {
        presetProgram(memberJson())
        val vm = vm(args = BookArgs(member = "m1"))
        vm.load()
        assertEquals("m1", vm.state.value.member?.id)
        assertEquals(1, fake.requestsTo("GET", "/branches/b1/members/m1").size)
        assertTrue("the times were read for the member", fake.requestsTo("GET", availability).all { "member_id=m1" in it.query })
    }

    @Test fun `a member preset uses the member's trainer, not the first provider`() = runBlocking {
        presetProgram(memberJson(trainer = "s2"))
        val vm = vm(args = BookArgs(member = "m1"))
        vm.load()
        assertEquals("s2", vm.state.value.provider?.id)
        assertEquals("m1", vm.state.value.member?.id)
        val asked = fake.requestsTo("GET", availability).map { query(it.query)["provider_staff_id"] }
        assertTrue(asked.isNotEmpty())
        assertTrue(asked.toString(), asked.all { it == "s2" })
    }

    @Test fun `a receptionist preset uses the assigned consultant`() = runBlocking {
        presetProgram(memberJson(trainer = "s1", consultant = "c1"))
        val vm = vm(role = ActingRole.receptionist, args = BookArgs(member = "m1"))
        vm.load()
        assertEquals("c1", vm.state.value.provider?.id)
        assertEquals("t2", vm.state.value.type?.id)
        assertEquals("m1", vm.state.value.member?.id)
    }

    @Test fun `a given provider wins over the member's trainer`() = runBlocking {
        presetProgram(memberJson(trainer = "s2"))
        val vm = vm(args = BookArgs(provider = "s1", member = "m1"))
        vm.load()
        assertEquals("s1", vm.state.value.provider?.id)
        assertNull("a trainee of s2 does not fit s1's session", vm.state.value.member)
    }

    @Test fun `an inactive member preset is not picked`() = runBlocking {
        presetProgram(memberJson(bookable = false))
        val vm = vm(args = BookArgs(member = "m1"))
        vm.load()
        assertNull(vm.state.value.member)
        assertTrue(vm.state.value.loaded)
    }

    // ---- type first, then staff (L17, D449)

    private val blank = BookArgs()

    @Test fun `opened blank leaves type and staff empty and reads no times`() = runBlocking {
        program()
        val vm = vm(args = blank)
        vm.load()
        val s = vm.state.value
        assertTrue(s.loaded)
        assertNull(s.error)
        assertNull(s.type)
        assertNull(s.provider)
        assertTrue(s.providers.isEmpty())
        assertEquals(listOf("t1", "t3", "t2"), s.types.map { it.id })
        assertTrue(fake.requestsTo("GET", availability).isEmpty())
        assertTrue(fake.requestsTo("GET", members).isEmpty())
    }

    @Test fun `a single type is chosen alone`() = runBlocking {
        program()
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(typeJson("t1", "trainer_session"))))
        val vm = vm(args = blank)
        vm.load()
        assertEquals("t1", vm.state.value.type?.id)
        assertNull("two trainers: the staff field waits", vm.state.value.provider)
        assertEquals(listOf("s1", "s2"), vm.state.value.providers.map { it.id })
    }

    @Test fun `choosing a type lists only its staff`() = runBlocking {
        program()
        val vm = vm(args = blank)
        vm.load()
        vm.setType("t1")
        assertEquals(listOf("s1", "s2"), vm.state.value.providers.map { it.id })
        assertNull(vm.state.value.provider)
        assertTrue("no member list or times before the staff is chosen", fake.requestsTo("GET", availability).isEmpty())
        vm.setProvider("s2")
        assertEquals(1, fake.requestsTo("GET", availability).size)
        assertEquals(1, fake.requestsTo("GET", members).size)
    }

    @Test fun `a single candidate is chosen alone`() = runBlocking {
        program()
        val vm = vm(args = blank)
        vm.load()
        vm.setType("t2")
        assertEquals(listOf("c1"), vm.state.value.providers.map { it.id })
        assertEquals("c1", vm.state.value.provider?.id)
    }

    @Test fun `a consultant picks any consultant for a meeting and none is chosen for them (D454)`() = runBlocking {
        program()
        fake.on(
            "GET", "/branches/b1/providers",
            page(listOf(providerJson("s1", "trainer", "Noa"), providerJson("c1", "consultant", "Gal"), providerJson("c2", "consultant", "Dov"))),
        )
        fake.on("GET", "/branches/b1/me/card", Answer.ok(StaffFixtures.cardOk.replace("\"s1\"", "\"c1\"")))
        val vm = vm(role = ActingRole.consultant, args = blank)
        vm.load()
        vm.setType("t2")
        assertEquals(listOf("c1", "c2"), vm.state.value.providers.map { it.id })
        assertNull("with two consultants the staff field starts empty, as on Windows", vm.state.value.provider)
        vm.setProvider("c2")
        assertEquals("c2", vm.state.value.provider?.id)
        assertEquals("c2", query(fake.requestsTo("GET", availability).last().query)["provider_staff_id"])
        vm.setType("t1")
        assertEquals("a consultant still books sessions on any trainer", listOf("s1"), vm.state.value.providers.map { it.id })
    }

    @Test fun `a consultant's form opened on another consultant starts on a meeting with them`() = runBlocking {
        program()
        fake.on(
            "GET", "/branches/b1/providers",
            page(listOf(providerJson("s1", "trainer", "Noa"), providerJson("c1", "consultant", "Gal"), providerJson("c2", "consultant", "Dov"))),
        )
        fake.on("GET", "/branches/b1/me/card", Answer.ok(StaffFixtures.cardOk.replace("\"s1\"", "\"c1\"")))
        // No way in names another consultant today (the calendar lists none); the kind rule calls them a trainer, and the
        // type is still the one they give.
        val vm = vm(role = ActingRole.consultant, args = BookArgs(provider = "c2"))
        vm.load()
        assertEquals("t2", vm.state.value.type?.id)
        assertEquals("c2", vm.state.value.provider?.id)
    }

    @Test fun `a type change keeps staff who give both and clears the rest`() = runBlocking {
        program()
        fake.on(
            "GET", "/branches/b1/providers",
            page(listOf(providerJson("s1", "trainer", "Noa"), providerJson("c1", "consultant", "Gal"), providerJson("c2", "consultant", "Dov"), providerJson("s2", "trainer", "Ron"))),
        )
        val vm = vm(args = BookArgs(provider = "s2"))
        vm.load()
        assertEquals("s2", vm.state.value.provider?.id)
        vm.setType("t3")
        assertEquals("a trainer gives couples sessions too", "s2", vm.state.value.provider?.id)
        vm.setType("t2")
        assertNull("a trainer gives no meetings and two consultants remain", vm.state.value.provider)
        assertEquals(listOf("c1", "c2"), vm.state.value.providers.map { it.id })
        assertTrue("nothing is read for an empty staff field", fake.requestsTo("GET", availability).none { query(it.query)["appointment_type_id"] == "t2" })
    }

    @Test fun `a person with both profiles is kept when the type changes between the kinds`() = runBlocking {
        program()
        val both = """{"id":"p1","display_name":"Pat","provider_profiles":[{"id":"x1","branch_id":"b1","kind":"trainer","enabled":true},{"id":"x2","branch_id":"b1","kind":"consultant","enabled":true}]}"""
        fake.on("GET", "/branches/b1/providers", page(listOf(providerJson("s1", "trainer", "Noa"), providerJson("c1", "consultant", "Gal"), both)))
        val vm = vm(args = BookArgs(provider = "p1"))
        vm.load()
        assertEquals("a person with both profiles starts on the trainer session", "t1", vm.state.value.type?.id)
        vm.setType("t2")
        assertEquals("p1", vm.state.value.provider?.id)
        assertEquals(listOf("c1", "p1"), vm.state.value.providers.map { it.id })
        vm.setProvider("p1")
        vm.choose(vm.state.value.starts.getValue(monday).first())
        vm.pickMember(member(trainer = null, consultant = "p1", counselling = 2))
        vm.choose(vm.state.value.starts.getValue(monday).first())
        vm.openConfirm()
        fake.on("POST", book, Answer.ok(MemberFixtures.appointment("a9", mon9)))
        vm.confirm()
        val body = fake.requestsTo("POST", book).single().body
        assertTrue(body, """"appointment_type_id":"t2"""" in body && """"provider_staff_id":"p1"""" in body)
    }

    @Test fun `a type change drops the chosen time`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        vm.pickMember(member())
        vm.choose(vm.state.value.starts.getValue(monday).first())
        assertNotNull(vm.state.value.chosen)
        vm.setType("t3")
        assertNull(vm.state.value.chosen)
        vm.openConfirm()
        assertNull("nothing can be confirmed with the old time", vm.state.value.confirm)
        assertTrue(fake.requestsTo("POST", book).isEmpty())
    }

    @Test fun `a type change away from a staff member who does not give it sends no booking`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        vm.pickMember(member())
        vm.choose(vm.state.value.starts.getValue(monday).first())
        vm.openConfirm()
        vm.setType("t2")
        assertEquals("c1", vm.state.value.provider?.id)
        vm.confirm()
        assertTrue(fake.requestsTo("POST", book).isEmpty())
    }

    @Test fun `opened on a consultant only provider starts on a meeting`() = runBlocking {
        program()
        val vm = vm(args = BookArgs(provider = "c1"))
        vm.load()
        assertEquals("t2", vm.state.value.type?.id)
        assertEquals("c1", vm.state.value.provider?.id)
    }

    @Test fun `opened on a trainer starts on a session not couples`() = runBlocking {
        programCouplesFirst()
        val vm = vm(args = BookArgs(provider = "s2"))
        vm.load()
        assertEquals("t1", vm.state.value.type?.id)
        assertEquals("s2", vm.state.value.provider?.id)
    }

    @Test fun `a member with a trainer fills both`() = runBlocking {
        presetProgram(memberJson(trainer = "s2"))
        val vm = vm(args = BookArgs(member = "m1"))
        vm.load()
        assertEquals("t1", vm.state.value.type?.id)
        assertEquals("s2", vm.state.value.provider?.id)
        assertEquals("m1", vm.state.value.member?.id)
    }

    @Test fun `a member nobody fits stays and is applied after the choices`() = runBlocking {
        presetProgram(memberJson(trainer = null, consultant = null))
        val vm = vm(args = BookArgs(member = "m1"))
        vm.load()
        assertNull(vm.state.value.type)
        assertNull(vm.state.value.provider)
        assertNull("not picked yet: nothing fits", vm.state.value.member)
        assertNull("and no dropped line either", vm.state.value.dropped)
        vm.setType("t2")
        assertEquals("a meeting takes any member", "m1", vm.state.value.member?.id)
        assertTrue("the times were read for the member", fake.requestsTo("GET", availability).all { "member_id=m1" in it.query })
    }

    @Test fun `a form opened for a member offers no tour`() = runBlocking {
        presetProgram(memberJson(trainer = "s2"))
        // A manager who books tours (the default fixture holds no tour permission).
        fun tourVm(args: BookArgs) = BookingViewModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, ToursFixtures.manager()), args,
            scope = appScope(), newKey = { "key" }, today = { today }, debounceMs = 0,
        )
        val blank = tourVm(BookArgs())
        blank.load()
        val forMember = tourVm(BookArgs(member = "m1"))
        forMember.load()
        assertNull("both loads succeeded", blank.state.value.error ?: forMember.state.value.error)
        assertEquals("the manager books tours", true, blank.state.value.tourOffered)
        assertEquals("a tour is for a guest, not this member", false, forMember.state.value.tourOffered)
    }

    @Test fun `the type argument starts on that type`() = runBlocking {
        program()
        val vm = vm(args = BookArgs(type = "t3"))
        vm.load()
        assertEquals("t3", vm.state.value.type?.id)
        assertNull(vm.state.value.provider)
        assertEquals(listOf("s1", "s2"), vm.state.value.providers.map { it.id })
    }

    @Test fun `a type nobody gives leaves the staff empty and breaks nothing`() = runBlocking {
        program()
        fake.on("GET", "/branches/b1/providers", page(listOf(providerJson("s1", "trainer", "Noa"))))
        val vm = vm(args = blank)
        vm.load()
        vm.setType("t2")
        assertTrue(vm.state.value.providers.isEmpty())
        assertNull(vm.state.value.provider)
        assertNull(vm.state.value.error)
    }

    @Test fun `a second load with nothing chosen changes nothing`() = runBlocking {
        program()
        val vm = vm(args = blank)
        vm.load()
        val before = vm.state.value
        val calls = fake.requests.size
        vm.load()
        assertEquals(before, vm.state.value)
        assertEquals("nothing is read again", calls, fake.requests.size)
    }

    @Test fun `a second load with choices made keeps them`() = runBlocking {
        program()
        val vm = vm(args = blank)
        vm.load()
        vm.setType("t1")
        vm.setProvider("s2")
        val before = vm.state.value
        vm.load()
        assertEquals("t1", vm.state.value.type?.id)
        assertEquals("s2", vm.state.value.provider?.id)
        assertEquals(before.starts, vm.state.value.starts)
    }

    private fun kotlinx.coroutines.CoroutineScope.launchConfirm(vm: BookingViewModel) = launch(Dispatchers.Default) { vm.confirm() }

    // ---- couples (plan 28b task 7)

    /** Types where the couples type sorts first by name, so only the default rule keeps it from being the default. */
    private fun programCouplesFirst(only: Boolean = false) {
        program()
        val couples = typeJson("t3", "couples_session").replace(""""name_he":"t3"""", """"name_he":"a-couples"""")
        val list = if (only) listOf(couples) else listOf(typeJson("t1", "trainer_session"), typeJson("t2", "consultant_meeting"), couples)
        fake.on("GET", "/branches/b1/appointment-types", page(list))
    }

    @Test fun `couples is never the default type`() = runBlocking {
        programCouplesFirst()
        val vm = vm()
        vm.load()
        assertEquals("sessions, couples, then meetings", listOf("t1", "t3", "t2"), vm.state.value.types.map { it.id })
        assertEquals("opened on a trainer: the session, not couples", "t1", vm.state.value.type?.id)
        vm.setType("t3")
        vm.setProvider("s2")
        assertEquals("a chosen couples type survives a staff change", "t3", vm.state.value.type?.id)
        vm.setType("t2")
        assertEquals("the only consultant is chosen alone", "c1", vm.state.value.provider?.id)
        vm.setType("t1")
        assertNull("the consultant does not give sessions: the staff field empties", vm.state.value.provider)
        assertEquals(listOf("s1", "s2"), vm.state.value.providers.map { it.id })
    }

    @Test fun `couples is the default only when it is the only type`() = runBlocking {
        programCouplesFirst(only = true)
        val vm = vm()
        vm.load()
        assertEquals("t3", vm.state.value.type?.id)
    }

    @Test fun `the couples count and name come from the couple`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        vm.pickMember(member(partner = "Eli", couplesCredit = 2))
        assertEquals(3, vm.state.value.credit?.available)
        assertEquals("Dana", vm.state.value.pickedName)
        vm.setType("t3")
        assertEquals(2, vm.state.value.credit?.available)
        assertEquals("Dana + Eli", vm.state.value.pickedName)
    }

    @Test fun `couples searches the trainer's trainees and refuses an unlinked pick`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        vm.setType("t3")
        assertEquals("s1", query(fake.requestsTo("GET", members).last().query)["assigned_trainer_id"])
        vm.pickMember(member())
        assertNull("an unlinked member cannot be picked for couples", vm.state.value.member)
        vm.pickMember(member(partner = "Eli", couplesCredit = 2))
        assertEquals("m1", vm.state.value.member?.id)
    }

    @Test fun `switching to couples drops an unlinked pick and keeps a linked one`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        vm.pickMember(member())
        vm.setType("t3")
        var s = vm.state.value
        assertNull(s.member)
        assertEquals("m1", s.dropped?.id)
        vm.setType("t1")
        vm.pickMember(member(partner = "Eli", couplesCredit = 2))
        vm.setType("t3")
        s = vm.state.value
        assertEquals("m1", s.member?.id)
        assertNull(s.dropped)
        assertNull(s.droppedReason)
    }

    @Test fun `the dropped line says not a couple`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        vm.pickMember(member())
        vm.setType("t3")
        assertEquals("booking.memberNotCouple", vm.state.value.droppedReason)
        // Dropped for the trainer, not the couple: the trainee line.
        vm.setType("t1")
        vm.pickMember(member(partner = "Eli", couplesCredit = 2))
        vm.setProvider("s2")
        assertEquals("booking.memberNotTrainee", vm.state.value.droppedReason)
    }

    @Test fun `couples body sends one member_id`() = runBlocking {
        program()
        fake.on("POST", book, Answer.ok(MemberFixtures.appointment("a9", mon9)))
        val vm = vm()
        vm.load()
        vm.setType("t3")
        ready(vm, member(partner = "Eli", couplesCredit = 2))
        vm.confirm()
        val body = fake.requestsTo("POST", book).single().body
        assertTrue(body, """"member_id":"m1"""" in body && """"appointment_type_id":"t3"""" in body)
        assertFalse(body, "partner" in body || "m2" in body)
    }

    @Test fun `PARTNER_NO_CREDIT is only an error, for a trainer or a manager`() = runBlocking {
        program()
        fake.on("POST", book, Answer.problem(409, "PARTNER_NO_CREDIT"))
        val vm = vm(role = ActingRole.trainer)
        vm.load()
        vm.pickMember(member(partner = "Eli", couplesCredit = 2))
        vm.setType("t3")
        vm.choose(vm.state.value.starts.getValue(monday).first())
        vm.openConfirm()
        vm.confirm()
        assertEquals(ConfirmStep.Summary, vm.state.value.confirm)
        assertEquals("PARTNER_NO_CREDIT", vm.state.value.error)
    }

    // ---- the trainer books member first (D472)

    private fun trainerVm(args: BookArgs = BookArgs()) = vm(role = ActingRole.trainer, args = args)

    @Test fun `a trainer lists trainees before any type`() = runBlocking {
        program()
        val vm = trainerVm()
        vm.load()
        val q = query(fake.requestsTo("GET", members).first().query)
        assertEquals("s1", q["assigned_trainer_id"])
        assertEquals("true", q["with_workouts"])
        assertFalse(q.containsKey("search"))
        assertNull(vm.state.value.type)
        assertTrue(vm.state.value.memberFirst)
        assertEquals(listOf("m1"), vm.state.value.results.map { it.id })
        assertEquals("no times are read before a type", 0, fake.requestsTo("GET", availability).size)
    }

    @Test fun `picking an unlinked trainee sets the session and reads times`() = runBlocking {
        program()
        val vm = trainerVm()
        vm.load()
        vm.pickMember(member())
        assertEquals("t1", vm.state.value.type?.id)
        assertEquals(1, vm.state.value.typeOptions.size)
        val asked = query(fake.requestsTo("GET", availability).single().query)
        assertEquals("t1", asked["appointment_type_id"])
        assertEquals("m1", asked["member_id"])
        assertTrue(vm.state.value.starts.isNotEmpty())
    }

    @Test fun `picking a linked trainee with both usable waits for the type`() = runBlocking {
        program()
        val vm = trainerVm()
        vm.load()
        vm.pickMember(member(partner = "Eli", couplesCredit = 2))
        assertNull(vm.state.value.type)
        assertEquals(listOf("t1", "t3"), vm.state.value.typeOptions.map { it.type.id })
        assertEquals(0, fake.requestsTo("GET", availability).size)
        vm.setType("t3")
        assertEquals("t3", vm.state.value.type?.id)
        assertEquals(1, fake.requestsTo("GET", availability).size)
    }

    @Test fun `zero couples preselects the session and setType refuses couples`() = runBlocking {
        program()
        val vm = trainerVm()
        vm.load()
        vm.pickMember(member(partner = "Eli", couplesCredit = 0))
        assertEquals("t1", vm.state.value.type?.id)
        assertEquals(dev.omni.pilot.appointments.TypeBlock.NO_COUPLES_WORKOUTS, vm.state.value.typeOptions.single { it.type.id == "t3" }.block)
        vm.setType("t3")
        assertEquals("t1", vm.state.value.type?.id)
    }

    @Test fun `partner at zero couples preselects the session and setType refuses couples`() = runBlocking {
        program()
        val vm = trainerVm()
        vm.load()
        vm.pickMember(member(partner = "Eli", couplesCredit = 2, partnerCouples = 0))
        assertEquals("t1", vm.state.value.type?.id)
        assertEquals(dev.omni.pilot.appointments.TypeBlock.PARTNER_NO_COUPLES_WORKOUTS, vm.state.value.typeOptions.single { it.type.id == "t3" }.block)
        vm.setType("t3")
        assertEquals("t1", vm.state.value.type?.id)
    }

    @Test fun `a preset member greys couples when the partner is at zero`() = runBlocking {
        presetProgram(memberJson(partner = "Eli", couplesCredit = 2, partnerCouples = 0))
        val vm = vm(args = BookArgs(member = "m1", provider = "s1"))
        vm.load()
        assertEquals("m1", vm.state.value.member?.id)
        assertEquals(mapOf("t3" to dev.omni.pilot.appointments.TypeBlock.PARTNER_NO_COUPLES_WORKOUTS), vm.state.value.couplesBlocked)
        vm.setType("t3")
        assertEquals("t1", vm.state.value.type?.id)
    }

    @Test fun `a member picked under a session at zero couples blocks the switch to couples`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        vm.setType("t1")
        vm.pickMember(member(partner = "Eli", couplesCredit = 0))
        assertEquals(mapOf("t3" to dev.omni.pilot.appointments.TypeBlock.NO_COUPLES_WORKOUTS), vm.state.value.couplesBlocked)
        vm.setType("t3")
        assertEquals("t1", vm.state.value.type?.id)
    }

    @Test fun `a member with usable couples leaves couples open`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        vm.setType("t1")
        vm.pickMember(member(partner = "Eli", couplesCredit = 2, partnerCouples = 2))
        assertTrue(vm.state.value.couplesBlocked.isEmpty())
    }

    @Test fun `changing the member clears the couples block`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        vm.setType("t1")
        vm.pickMember(member(partner = "Eli", couplesCredit = 0))
        assertTrue(vm.state.value.couplesBlocked.isNotEmpty())
        vm.changeMember()
        assertTrue(vm.state.value.couplesBlocked.isEmpty())
    }

    @Test fun `changing member drops type, time and options`() = runBlocking {
        program()
        val vm = trainerVm()
        vm.load()
        vm.pickMember(member(partner = "Eli", couplesCredit = 2))
        vm.setType("t3")
        vm.choose(vm.state.value.starts.getValue(monday).first())
        vm.changeMember()
        val s = vm.state.value
        assertNull(s.member)
        assertNull(s.type)
        assertNull(s.chosen)
        assertTrue(s.typeOptions.isEmpty())
        assertTrue(s.starts.isEmpty())
    }

    @Test fun `a preset member with nothing usable shows NO_CREDIT and reads no times`() = runBlocking {
        presetProgram(memberJson(credit = 0))
        val vm = trainerVm(BookArgs(member = "m1"))
        vm.load()
        val s = vm.state.value
        assertEquals("m1", s.member?.id)
        assertNull(s.type)
        assertEquals(listOf("NO_CREDIT"), s.notices)
        assertEquals(0, fake.requestsTo("GET", availability).size)
    }

    @Test fun `partner no credit from the server keeps member and type`() = runBlocking {
        program()
        fake.on("POST", book, Answer.problem(422, "PARTNER_NO_CREDIT"))
        val vm = trainerVm()
        vm.load()
        vm.pickMember(member(partner = "Eli", couplesCredit = 2, partnerCouples = 1))
        vm.setType("t3")
        vm.choose(vm.state.value.starts.getValue(monday).first())
        vm.openConfirm()
        vm.confirm()
        val s = vm.state.value
        assertEquals("PARTNER_NO_CREDIT", s.error)
        assertEquals("m1", s.member?.id)
        assertEquals("t3", s.type?.id)
        assertEquals(ConfirmStep.Summary, s.confirm)
    }

    @Test fun `a times answer for the old member is dropped after a change`() = runBlocking {
        program()
        val hold = fake.hold("GET", availability, once = true)
        val vm = trainerVm()
        vm.load()
        val first = async(Dispatchers.Default) { vm.pickMember(member(id = "m1")) }
        awaitUntil { hold.isReached }
        vm.changeMember()
        hold.release()
        first.await()
        assertTrue("the old member's times do not show", vm.state.value.starts.isEmpty())
        assertNull(vm.state.value.member)
        vm.pickMember(member(id = "m2", partner = "Eli", couplesCredit = 2))
        assertEquals("m2", vm.state.value.member?.id)
        assertEquals(listOf("t1", "t3"), vm.state.value.typeOptions.map { it.type.id })
        assertTrue(vm.state.value.starts.isEmpty())
    }

    @Test fun `manager order is unchanged`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        val s = vm.state.value
        assertFalse(s.memberFirst)
        assertEquals("t1", s.type?.id)
        assertTrue(s.typeOptions.isEmpty())
        val q = query(fake.requestsTo("GET", members).first().query)
        assertEquals("s1", q["assigned_trainer_id"])
        assertFalse(q.containsKey("with_workouts"))
    }

    @Test fun `couples type refuses a linked member at zero couples`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        vm.setType("t3")
        vm.pickMember(member(partner = "Eli", couplesCredit = 0))
        assertNull(vm.state.value.member)
    }

    @Test fun `couples type refuses a linked member whose partner is at zero`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        vm.setType("t3")
        vm.pickMember(member(partner = "Eli", couplesCredit = 2, partnerCouples = 0))
        assertNull(vm.state.value.member)
    }

    @Test fun `a dropped member who fits again is restored with no dropped line`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        vm.pickMember(member())
        vm.setType("t3")
        assertNull(vm.state.value.member)
        assertEquals("booking.memberNotCouple", vm.state.value.droppedReason)
        vm.setType("t1")
        val s = vm.state.value
        assertEquals("m1", s.member?.id)
        assertNull(s.dropped)
        assertNull(s.droppedReason)
    }

    @Test fun `a dropped member stays dropped while they still do not fit`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        vm.pickMember(member())
        vm.setType("t3")
        vm.setProvider("s2")
        val s = vm.state.value
        assertNull(s.member)
        assertEquals("m1", s.dropped?.id)
        assertEquals("booking.memberNotCouple", s.droppedReason)
    }

    @Test fun `a dropped member stays dropped on a solo type when the provider is not their trainer`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        vm.pickMember(member())
        vm.setType("t3")
        vm.setProvider("s2")
        vm.setType("t1")
        val s = vm.state.value
        assertEquals("t1", s.type?.id)
        assertEquals("s2", s.provider?.id)
        assertNull(s.member)
        assertEquals("m1", s.dropped?.id)
        assertEquals("booking.memberNotTrainee", s.droppedReason)
        // Back on their own trainer the solo type takes them again.
        vm.setProvider("s1")
        assertEquals("m1", vm.state.value.member?.id)
        assertNull(vm.state.value.dropped)
    }

    // ---- consultant required

    private suspend fun counselling(m: Member = member(trainer = null, credit = null, counselling = 2)): BookingViewModel {
        program()
        val vm = vm(args = BookArgs(provider = "c1"))
        vm.load()
        vm.pickMember(m)
        return vm
    }

    @Test fun `a counselling type with no assigned consultant needs one`() = runBlocking {
        val vm = counselling()
        assertEquals("t2", vm.state.value.type?.id)
        assertTrue(vm.state.value.needsConsultant)
    }

    @Test fun `no need for a workout or with a consultant assigned`() = runBlocking {
        val workout = vm()
        program()
        workout.load()
        workout.pickMember(member())
        assertEquals("t1", workout.state.value.type?.id)
        assertFalse(workout.state.value.needsConsultant)
        val assigned = counselling(member(trainer = null, credit = null, counselling = 2, consultant = "c9"))
        assertFalse(assigned.state.value.needsConsultant)
        val none = vm()
        none.load()
        assertFalse("no member picked", none.state.value.needsConsultant)
    }

    @Test fun `choose consultant opens the window with consultant providers`() = runBlocking {
        val vm = counselling()
        vm.openConsultant()
        assertNotNull(vm.state.value.consultant)
        assertEquals(listOf("c1"), vm.state.value.consultant!!.consultants.map { it.id })
        assertEquals("consultant", query(fake.requestsTo("GET", "/branches/b1/providers").last().query)["kind"])
        vm.closeConsultant()
        assertNull(vm.state.value.consultant)
    }

    @Test fun `after assigning the member is read again and the need goes`() = runBlocking {
        val vm = counselling()
        vm.openConsultant()
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(memberJson(trainer = null, credit = null, counselling = 2, consultant = "c1")))
        vm.consultantDone()
        assertNull(vm.state.value.consultant)
        assertEquals(1, fake.requestsTo("GET", "/branches/b1/members/m1").size)
        assertEquals("c1", vm.state.value.member?.assigned_consultant?.staff_id)
        assertFalse(vm.state.value.needsConsultant)
    }

    @Test fun `the provider stays after assigning`() = runBlocking {
        val vm = counselling()
        assertEquals("c1", vm.state.value.provider?.id)
        vm.openConsultant()
        // The member's consultant is another one; the booking's provider is still the one chosen (ruling 5).
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(memberJson(trainer = null, credit = null, counselling = 2, consultant = "c9")))
        vm.consultantDone()
        assertEquals("c1", vm.state.value.provider?.id)
        assertEquals("t2", vm.state.value.type?.id)
    }

    @Test fun `after assigning the times are read again and the stale reason goes`() = runBlocking {
        program()
        fake.on("GET", availability, Answer.ok(MemberFixtures.availability(listOf(start(mon9)), reasons = listOf("CONSULTANT_REQUIRED"))))
        val vm = vm(args = BookArgs(provider = "c1"))
        vm.load()
        vm.pickMember(member(trainer = null, credit = null, counselling = 2))
        assertEquals(listOf("CONSULTANT_REQUIRED"), vm.state.value.reasons)
        val day = vm.state.value.day
        vm.openConsultant()
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(memberJson(trainer = null, credit = null, counselling = 2, consultant = "c1")))
        fake.on("GET", availability, Answer.ok(MemberFixtures.availability(listOf(start(mon9)))))
        vm.consultantDone()
        assertTrue(vm.state.value.reasons.isEmpty())
        assertEquals("c1", vm.state.value.provider?.id)
        assertEquals(day, vm.state.value.day)
    }

    @Test fun `the consultant refusal shows once, in the consultant part, while one is needed`() = runBlocking {
        program()
        fake.on("GET", availability, Answer.ok(MemberFixtures.availability(listOf(start(mon9)), reasons = listOf("CONSULTANT_REQUIRED"))))
        val vm = vm(args = BookArgs(provider = "c1"))
        vm.load()
        vm.pickMember(member(trainer = null, credit = null, counselling = 2))
        val s = vm.state.value
        assertTrue(s.needsConsultant)
        assertEquals(listOf("CONSULTANT_REQUIRED"), s.reasons)
        assertFalse("the notices above the times do not repeat it (issue 48)", "CONSULTANT_REQUIRED" in s.notices)
    }

    @Test fun `the consultant refusal stays among the notices when the pick already shows a consultant`() = runBlocking {
        program()
        fake.on("GET", availability, Answer.ok(MemberFixtures.availability(listOf(start(mon9)), reasons = listOf("CONSULTANT_REQUIRED"))))
        val vm = vm(args = BookArgs(provider = "c1"))
        vm.load()
        vm.pickMember(member(trainer = null, credit = null, counselling = 2, consultant = "c1"))
        val s = vm.state.value
        assertFalse(s.needsConsultant)
        assertTrue("with no consultant part on the form, the server's refusal is the only place it shows", "CONSULTANT_REQUIRED" in s.notices)
    }

    @Test fun `a failed member read after assigning is quiet, keeps the old pick and still reads the times`() = runBlocking {
        val vm = counselling()
        vm.openConsultant()
        val timesBefore = fake.requestsTo("GET", availability).size
        fake.on("GET", "/branches/b1/members/m1", Answer.problem(500, "SERVER_ERROR"))
        vm.consultantDone()
        val s = vm.state.value
        assertNull(s.consultant)
        assertNull("a failed re-read is not an error on the form", s.error)
        assertNull(s.consultantError)
        assertEquals("the old copy stays", "m1", s.member?.id)
        assertNull(s.member?.assigned_consultant)
        assertEquals(1, fake.requestsTo("GET", "/branches/b1/members/m1").size)
        assertEquals(timesBefore + 1, fake.requestsTo("GET", availability).size)
    }

    @Test fun `changing the member closes the consultant window`() = runBlocking {
        val vm = counselling()
        vm.openConsultant()
        assertNotNull(vm.state.value.consultant)
        vm.changeMember()
        assertNull(vm.state.value.consultant)
        assertNull(vm.state.value.consultantError)
        assertNull(vm.state.value.member)
    }

    @Test fun `a failed providers read shows the error and opens nothing`() = runBlocking {
        val vm = counselling()
        fake.on("GET", "/branches/b1/providers", Answer.problem(500, "SERVER_ERROR"))
        vm.openConsultant()
        assertNull(vm.state.value.consultant)
        assertNotNull(vm.state.value.consultantError)
    }

    @Test fun `a double tap on choose consultant builds one window and the later answer does not replace it`() = runBlocking {
        val vm = counselling()
        val providers = "/branches/b1/providers"
        // The first tap reader is held; the second tap comes after it, finishes and builds the window.
        val hold = fake.hold("GET", providers)
        val first = async(Dispatchers.Default) { vm.openConsultant() }
        awaitUntil { hold.isReached }
        fake.hold("GET", providers).release()
        vm.openConsultant()
        val built = vm.state.value.consultant
        assertNotNull(built)
        hold.release()
        first.await()
        assertTrue("the window that was built stays", vm.state.value.consultant === built)
    }

    @Test fun `a consultant read error goes when another type is chosen`() = runBlocking {
        program()
        fake.on(
            "GET", "/branches/b1/appointment-types",
            page(listOf(typeJson("t1", "trainer_session"), typeJson("t2", "consultant_meeting"), typeJson("t5", "consultant_meeting"))),
        )
        val vm = vm(args = BookArgs(provider = "c1"))
        vm.load()
        vm.pickMember(member(trainer = null, credit = null, counselling = 2))
        fake.on("GET", "/branches/b1/providers", Answer.problem(500, "SERVER_ERROR"))
        vm.openConsultant()
        assertNotNull(vm.state.value.consultantError)
        vm.setType("t5")
        assertEquals("t5", vm.state.value.type?.id)
        assertNull("the error belonged to the other pick", vm.state.value.consultantError)
    }

    @Test fun `the member list is read again after a consultant is assigned so a re-pick shows it`() = runBlocking {
        val vm = counselling()
        assertNull(vm.state.value.results.single().assigned_consultant)
        vm.openConsultant()
        val assigned = memberJson(trainer = null, credit = null, counselling = 2, consultant = "c1")
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(assigned))
        fake.on("GET", members, page(listOf(assigned)))
        vm.consultantDone()
        assertEquals("c1", vm.state.value.results.single().assigned_consultant?.staff_id)
        vm.changeMember()
        vm.pickMember(vm.state.value.results.single())
        assertFalse("a re-pick from the form's own list is the assigned copy", vm.state.value.needsConsultant)
    }

    @Test fun `a couple reads in the order the calendar list shows it`() = runBlocking {
        program()
        val vm = vm()
        vm.load()
        // The server stores the lower member id first and the calendar list prints them so; the form does the same.
        vm.pickMember(member(id = "m9", partner = "Eli", couplesCredit = 2))
        vm.setType("t3")
        assertEquals("Eli + Dana", vm.state.value.pickedName)
        vm.changeMember()
        vm.pickMember(member(id = "m1", partner = "Eli", couplesCredit = 2))
        assertEquals("Dana + Eli", vm.state.value.pickedName)
    }

    @Test fun `a booking that is out finishes when the scope that launched it is cancelled`() = runBlocking {
        program()
        fake.on("POST", book, Answer.ok(MemberFixtures.appointment("a9", mon9)))
        val vm = ready(vm())
        val hold = fake.hold("POST", book)
        val job = kotlinx.coroutines.CoroutineScope(Dispatchers.Default).launch { vm.confirm() }
        awaitUntil { hold.isReached }
        job.cancel()
        hold.release()
        awaitUntil { vm.state.value.done != null && !vm.state.value.busy }
        assertEquals("a9", vm.state.value.done?.id)
    }
}
