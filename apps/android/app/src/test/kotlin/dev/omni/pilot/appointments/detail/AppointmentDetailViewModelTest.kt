package dev.omni.pilot.appointments.detail

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.appointments.detail.DetailFixtures.PATH
import dev.omni.pilot.appointments.detail.DetailFixtures.WHATSAPP
import dev.omni.pilot.appointments.detail.DetailFixtures.appt
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.query
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.ui.Feedback
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class AppointmentDetailViewModelTest {
    private val fake = FakeApi()
    private val cancel = "$PATH/cancel"
    private val reminderPath = "$PATH/prepared-whatsapp-reminder"
    private val opened = mutableListOf<String>()

    @Before fun clean() = Feedback.clear()

    private fun vm(
        role: ActingRole = ActingRole.manager,
        canOpen: Boolean = true,
        keys: Iterator<String> = generateSequence(1) { it + 1 }.map { "key-$it" }.iterator(),
        me: dev.omni.pilot.api.model.Me = MemberFixtures.me,
    ) = AppointmentDetailViewModel(
        fake.api, ActingContext(fake.api, "b1", role, me), "a1",
        external = { url -> opened += url; canOpen },
        scope = CoroutineScope(Dispatchers.Unconfined),
        newKey = { keys.next() },
    )

    private fun keys(path: String) = fake.requestsTo("POST", path).map { it.headers["idempotency-key"] }

    private fun loaded(vm: AppointmentDetailViewModel) = vm.state.value as DetailState.Loaded

    @Test fun `buttons follow allowed_actions only`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(actions = """["move","teleport"]""")))
        val vm = vm()
        vm.load()
        assertEquals(listOf(DetailAction.Move), loaded(vm).appt.detailActions(ActingRole.receptionist, dev.omni.pilot.staff.rolePowers(ActingRole.receptionist)))
    }

    @Test fun `actions keep Expo's order`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(actions = """["duration","cancel","contact","prepared_reminder","move"]""")))
        val vm = vm()
        vm.load()
        assertEquals(
            listOf(DetailAction.Contact, DetailAction.Reminder, DetailAction.Move, DetailAction.Handoff, DetailAction.Duration, DetailAction.Cancel),
            loaded(vm).appt.detailActions(ActingRole.manager, dev.omni.pilot.staff.rolePowers(ActingRole.manager)),
        )
    }

    @Test fun `detail actions by viewer`() {
        fun actions(role: ActingRole, kind: String = "trainer", allowed: String = """["move","cancel"]""") =
            OmniJson.json.decodeFromString(dev.omni.pilot.api.model.Appointment.serializer(), appt(actions = allowed, kind = kind)).detailActions(role, dev.omni.pilot.staff.rolePowers(role))
        assertTrue(DetailAction.Handoff in actions(ActingRole.trainer))
        assertTrue(DetailAction.Handoff in actions(ActingRole.manager))
        assertFalse(DetailAction.Handoff in actions(ActingRole.receptionist))
        assertFalse(DetailAction.Handoff in actions(ActingRole.consultant))
        assertFalse(DetailAction.Handoff in actions(ActingRole.manager, kind = "consultant"))
        assertFalse("hand-off needs move", DetailAction.Handoff in actions(ActingRole.manager, allowed = """["cancel"]"""))
        assertFalse(DetailAction.Duration in actions(ActingRole.manager))
        assertTrue(DetailAction.Duration in actions(ActingRole.manager, allowed = """["duration"]"""))
    }

    @Test fun `a changedAll event reloads the detail`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(version = 3)))
        val vm = vm()
        vm.load()
        // UNDISPATCHED: the collector has subscribed to the events (which have no replay) when async returns.
        val watcher = async(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) { vm.watch() }
        fake.on("GET", PATH, Answer.ok(appt(version = 4)))
        AppointmentChanges.changedAll()
        withTimeout(5_000) { while (loaded(vm).appt.version != 4) kotlinx.coroutines.delay(20) }
        watcher.cancel()
        assertEquals(4, loaded(vm).appt.version)
    }

    @Test fun `a changed length writes the returned appointment and closes the window`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(version = 3, actions = """["duration"]""")))
        fake.on("PATCH", "$PATH/duration", Answer.ok(appt(version = 4, actions = """["duration"]""")))
        val vm = vm()
        vm.load()
        vm.openDuration()
        val model = vm.extras.value.duration!!
        model.more()
        model.setReason("longer")
        model.submit()
        awaitUntil { !model.state.value.busy }
        assertEquals(4, loaded(vm).appt.version)
        assertNull(vm.extras.value.duration)
    }

    @Test fun `a length conflict reads the appointment again`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(version = 3, actions = """["duration"]""")), Answer.ok(appt(version = 5, actions = """["duration"]""")))
        fake.on("PATCH", "$PATH/duration", Answer.problem(409, "VERSION_CONFLICT"))
        val vm = vm()
        vm.load()
        vm.openDuration()
        val model = vm.extras.value.duration!!
        model.more()
        model.setReason("longer")
        model.submit()
        awaitUntil { !model.state.value.busy }
        assertEquals(2, fake.requestsTo("GET", PATH).size)
        assertEquals(5, loaded(vm).appt.version)
        assertNotNull(vm.extras.value.duration)
        assertEquals("VERSION_CONFLICT", model.state.value.error)
    }

    private val noCharge = MemberFixtures.meAllowing(ActingRole.manager, "credits.cancel_no_charge")

    @Test fun `cancel sends version, confirmed and reason`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(version = 3)))
        fake.on("POST", cancel, Answer.ok(appt(version = 4, status = "cancelled", actions = "[]", cancelReason = "sick")))
        val vm = vm(me = noCharge)
        vm.load()
        val event = async(start = CoroutineStart.UNDISPATCHED) { AppointmentChanges.events.first() }
        vm.openCancel()
        vm.cancel("  sick  ", true)
        val body = fake.requestsTo("POST", cancel).single().body
        assertTrue(body, """"expected_version":3""" in body)
        assertTrue(body, """"confirmed":true""" in body)
        assertTrue(body, """"reason":"sick"""" in body)
        assertTrue(body, """"return_credit":true""" in body)
        assertEquals("a1", event.await())
        assertEquals(K.FEEDBACK_CANCELLED, Feedback.message.value)
        assertEquals(4, loaded(vm).appt.version)
        assertNull("the window closes", vm.extras.value.cancel)
    }

    @Test fun `a blank reason sends nothing`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt()))
        val vm = vm()
        vm.load()
        vm.openCancel()
        vm.cancel("   ", true)
        assertTrue(fake.requestsTo("POST", cancel).isEmpty())
        assertTrue(vm.extras.value.cancel!!.reasonMissing)
    }

    @Test fun `a workout cancelled by a role without the no-charge permission sends return_credit false`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt()))
        fake.on("POST", cancel, Answer.ok(appt(status = "cancelled", actions = "[]")))
        val vm = vm(role = ActingRole.trainer, me = MemberFixtures.meAllowing(ActingRole.trainer, "credits.request_no_charge"))
        vm.load()
        assertFalse("no choice is offered", loaded(vm).appt.canReturnCredit(vm.noChargeCancel))
        vm.openCancel()
        vm.cancel("sick", true)
        val body = fake.requestsTo("POST", cancel).single().body
        assertTrue(body, """"return_credit":false""" in body)
    }

    @Test fun `a missing role_permissions list is no permission`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt()))
        fake.on("POST", cancel, Answer.ok(appt(status = "cancelled", actions = "[]")))
        val vm = vm()
        vm.load()
        assertFalse(vm.noChargeCancel)
        vm.openCancel()
        vm.cancel("sick", true)
        assertTrue(""""return_credit":false""" in fake.requestsTo("POST", cancel).single().body)
    }

    @Test fun `a permission held by another role does not count`() = runBlocking {
        val vm = vm(role = ActingRole.trainer, me = MemberFixtures.meAllowing(ActingRole.manager, "credits.cancel_no_charge"))
        assertFalse(vm.noChargeCancel)
    }

    @Test fun `a consultant meeting keeps its choice without the permission`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(kind = "consultant")))
        fake.on("POST", cancel, Answer.ok(appt(kind = "consultant", status = "cancelled", actions = "[]")))
        val vm = vm()
        vm.load()
        assertTrue(loaded(vm).appt.canReturnCredit(vm.noChargeCancel))
        vm.openCancel()
        vm.cancel("sick", true)
        assertTrue(""""return_credit":true""" in fake.requestsTo("POST", cancel).single().body)
    }

    @Test fun `a manager-override trainer session sends return_credit false (the API requires it, D142)`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(credit = """{"source":"manager_override","returned":false}""")))
        fake.on("POST", cancel, Answer.ok(appt(status = "cancelled", actions = "[]")))
        val vm = vm(me = noCharge)
        vm.load()
        assertFalse(loaded(vm).appt.canReturnCredit(vm.noChargeCancel))
        vm.openCancel()
        vm.cancel("no show", true)
        val body = fake.requestsTo("POST", cancel).single().body
        assertTrue(body, """"return_credit":false""" in body)
    }

    @Test fun `a retried cancel reuses its key`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt()))
        fake.on("POST", cancel, Answer.NetworkFailure, Answer.NetworkFailure, Answer.ok(appt(status = "cancelled", actions = "[]")))
        val vm = vm()
        vm.load()
        vm.openCancel()
        vm.cancel("sick", true)
        assertEquals("the window stays for the retry", K.COMMON_NETWORK_ERROR, vm.extras.value.cancel!!.error)
        vm.cancel("sick", true)
        vm.cancel("sick", true)
        val sent = keys(cancel)
        assertEquals(3, sent.size)
        assertNotNull(sent[0])
        assertEquals(sent[0], sent[1])
        assertEquals(sent[0], sent[2])
        assertNull(vm.extras.value.cancel)
    }

    @Test fun `after a 500 the same key goes again, the window stays open and nothing is read again`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt()))
        fake.on("POST", cancel, Answer.problem(500, "INTERNAL"), Answer.ok(appt(status = "cancelled", actions = "[]")))
        val vm = vm()
        vm.load()
        vm.openCancel()
        vm.cancel("sick", true)
        val form = vm.extras.value.cancel
        assertNotNull("the window stays for the retry", form)
        assertEquals("INTERNAL", form!!.error)
        assertEquals(1, fake.requestsTo("GET", PATH).size)
        vm.cancel("sick", true)
        val sent = keys(cancel)
        assertEquals(2, sent.size)
        assertEquals(sent[0], sent[1])
        assertNull(vm.extras.value.cancel)
    }

    @Test fun `after OPERATION_IN_PROGRESS the same key goes again`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt()))
        fake.on("POST", cancel, Answer.problem(409, "OPERATION_IN_PROGRESS"), Answer.ok(appt(status = "cancelled", actions = "[]")))
        val vm = vm()
        vm.load()
        vm.openCancel()
        vm.cancel("sick", true)
        assertNotNull(vm.extras.value.cancel)
        vm.cancel("sick", true)
        val sent = keys(cancel)
        assertEquals(2, sent.size)
        assertEquals(sent[0], sent[1])
    }

    @Test fun `a refusal from the server makes the next try a new key`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt()))
        fake.on("POST", cancel, Answer.problem(422, "VALIDATION"), Answer.ok(appt(status = "cancelled", actions = "[]")))
        val vm = vm()
        vm.load()
        vm.openCancel()
        vm.cancel("sick", true)
        assertNotNull(vm.extras.value.cancel)
        vm.cancel("sick", true)
        val sent = keys(cancel)
        assertEquals(2, sent.size)
        assertNotEquals(sent[0], sent[1])
    }

    @Test fun `a version read between a lost answer and the retry is a new key`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(version = 3)))
        fake.on("POST", cancel, Answer.problem(502, "BAD_GATEWAY"), Answer.ok(appt(version = 5, status = "cancelled", actions = "[]")))
        val vm = vm()
        vm.load()
        vm.openCancel()
        vm.cancel("sick", true)
        val watcher = async(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) { vm.watch() }
        fake.on("GET", PATH, Answer.ok(appt(version = 4)))
        AppointmentChanges.changedAll()
        withTimeout(5_000) { while (loaded(vm).appt.version != 4) kotlinx.coroutines.delay(20) }
        watcher.cancel()
        vm.confirmCancel()
        val posts = fake.requestsTo("POST", cancel)
        assertEquals(2, posts.size)
        assertTrue(posts[1].body, """"expected_version":4""" in posts[1].body)
        assertNotEquals("another version is another body", posts[0].headers["idempotency-key"], posts[1].headers["idempotency-key"])
    }

    @Test fun `another reason or choice is a new key`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt()))
        fake.on("POST", cancel, Answer.NetworkFailure)
        val vm = vm()
        vm.load()
        vm.openCancel()
        vm.cancel("sick", true)
        vm.cancel("away", true)
        vm.cancel("away", false)
        assertEquals(3, keys(cancel).toSet().size)
    }

    @Test fun `version conflict reloads and keeps the reason`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(version = 3)), Answer.ok(appt(version = 4)))
        fake.on(
            "POST", cancel,
            Answer.problem(409, "VERSION_CONFLICT"),
            Answer.ok(appt(version = 5, status = "cancelled", actions = "[]")),
        )
        val vm = vm()
        vm.load()
        vm.openCancel()
        vm.cancel("sick", false)
        assertEquals("the appointment was read again", 2, fake.requestsTo("GET", PATH).size)
        assertEquals("nothing was resent with the stale version", 1, fake.requestsTo("POST", cancel).size)
        assertEquals(4, loaded(vm).appt.version)
        val form = vm.extras.value.cancel!!
        assertEquals("sick", form.reason)
        assertFalse(form.returnCredit)
        assertEquals("VERSION_CONFLICT", form.error)
        // The next press sends the new version, under a new key.
        vm.confirmCancel()
        val posts = fake.requestsTo("POST", cancel)
        assertEquals(2, posts.size)
        assertTrue(posts[0].body, """"expected_version":3""" in posts[0].body)
        assertTrue(posts[1].body, """"expected_version":4""" in posts[1].body)
        assertNotEquals(posts[0].headers["idempotency-key"], posts[1].headers["idempotency-key"])
    }

    @Test fun `a failed reload after a conflict does not send the stale version`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(version = 3)), Answer.NetworkFailure)
        fake.on("POST", cancel, Answer.problem(409, "VERSION_CONFLICT"), Answer.ok(appt(status = "cancelled", actions = "[]")))
        val vm = vm()
        vm.load()
        vm.openCancel()
        vm.cancel("sick", true)
        vm.confirmCancel()
        assertEquals("the stale version is never resent", 1, fake.requestsTo("POST", cancel).size)
        assertEquals("sick", vm.extras.value.cancel!!.reason)
    }

    @Test fun `reminder for a couple asks which member and sends member_id`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(actions = """["prepared_reminder"]""", partnerId = "m2", partner = "Gal")))
        fake.on("GET", reminderPath, DetailFixtures.reminder())
        val vm = vm()
        vm.load()
        vm.remind("he")
        assertTrue(vm.extras.value.choosing)
        assertTrue("nothing is asked of the server until a member is chosen", fake.requestsTo("GET", reminderPath).isEmpty())
        vm.reminder("m2", "he")
        val q = query(fake.requestsTo("GET", reminderPath).single().query)
        assertEquals("m2", q["member_id"])
        assertEquals("he", q["language"])
        assertEquals(listOf(WHATSAPP), opened)
        assertFalse(vm.extras.value.choosing)
    }

    @Test fun `reminder opens the url and says it was opened`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(actions = """["prepared_reminder"]""")))
        fake.on("GET", reminderPath, DetailFixtures.reminder())
        val vm = vm()
        vm.load()
        vm.remind("en")
        val q = query(fake.requestsTo("GET", reminderPath).single().query)
        assertEquals("en", q["language"])
        assertFalse("a single member needs no member_id", q.containsKey("member_id"))
        assertEquals(listOf(WHATSAPP), opened)
        assertTrue(vm.extras.value.reminderOpened)
        assertFalse(vm.extras.value.whatsappMissing)
    }

    @Test fun `no WhatsApp app shows the missing banner`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(actions = """["prepared_reminder","contact"]""")))
        fake.on("GET", reminderPath, DetailFixtures.reminder())
        fake.on("GET", "$PATH/contact", DetailFixtures.contact())
        val vm = vm(canOpen = false)
        vm.load()
        vm.remind("he")
        assertTrue(vm.extras.value.whatsappMissing)
        assertFalse("opening failed, so nothing is claimed", vm.extras.value.reminderOpened)
        vm.dismissNotes()
        assertFalse(vm.extras.value.whatsappMissing)
        vm.contact()
        assertTrue(vm.extras.value.whatsappMissing)
    }

    @Test fun `contact opens the branch or trainer link`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt(actions = """["contact"]""")))
        fake.on("GET", "$PATH/contact", DetailFixtures.contact("branch"))
        val vm = vm(ActingRole.member)
        vm.load()
        assertEquals("branch", vm.extras.value.contact?.destination?.value)
        vm.contact()
        assertEquals(listOf(WHATSAPP), opened)
        assertFalse(vm.extras.value.whatsappMissing)
    }

    @Test fun `not found is gone`() = runBlocking {
        fake.on("GET", PATH, Answer.problem(404, "NOT_FOUND"))
        val vm = vm()
        vm.load()
        assertEquals(DetailState.Gone, vm.state.value)
    }

    @Test fun `another failure can be tried again`() = runBlocking {
        fake.on("GET", PATH, Answer.NetworkFailure, Answer.ok(appt()))
        val vm = vm()
        vm.load()
        assertTrue(vm.state.value is DetailState.Failed)
        vm.load()
        assertTrue(vm.state.value is DetailState.Loaded)
    }

    // ---- ask for the workout back (plan 34)

    private val asker = MemberFixtures.meAllowing(ActingRole.trainer, "credits.request_no_charge")

    @Test fun `a trainer is offered the request on a package-funded trainer session, and it sends the no-charge body`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt()))
        fake.on("POST", cancel, Answer.ok(appt(status = "cancelled", actions = "[]")))
        val vm = vm(role = ActingRole.trainer, me = asker)
        vm.load()
        assertTrue(vm.askNoChargeOffered)
        vm.openCancel()
        vm.setAskNoCharge(true)
        vm.cancel("  sick  ", false)
        val body = fake.requestsTo("POST", cancel).single().body
        assertTrue(body, """"return_credit":false""" in body)
        assertTrue(body, """"no_charge_request":{"reason":"sick"}""" in body)
        assertEquals(K.FEEDBACK_CANCELLED_REQUESTED, Feedback.message.value)
        assertNull(vm.extras.value.cancel)
    }

    @Test fun `with the request off the body is what it was`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt()))
        fake.on("POST", cancel, Answer.ok(appt(status = "cancelled", actions = "[]")))
        val vm = vm(role = ActingRole.trainer, me = asker)
        vm.load()
        vm.openCancel()
        vm.cancel("sick", true)
        val body = fake.requestsTo("POST", cancel).single().body
        assertTrue(body, """"return_credit":false""" in body)
        assertFalse(body, "no_charge_request" in body)
        assertEquals(K.FEEDBACK_CANCELLED, Feedback.message.value)
    }

    @Test fun `turning the request on after a dropped connection makes a new key`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(appt()))
        fake.on("POST", cancel, Answer.NetworkFailure, Answer.ok(appt(status = "cancelled", actions = "[]")))
        val vm = vm(role = ActingRole.trainer, me = asker)
        vm.load()
        vm.openCancel()
        vm.setCancelReason("sick")
        vm.confirmCancel()
        vm.setAskNoCharge(true)
        vm.confirmCancel()
        val sent = keys(cancel)
        assertEquals(2, sent.size)
        assertNotEquals(sent[0], sent[1])
        assertFalse("no_charge_request" in fake.requestsTo("POST", cancel)[0].body)
        assertTrue("no_charge_request" in fake.requestsTo("POST", cancel)[1].body)
    }

    @Test fun `the request is offered to nobody else`() = runBlocking {
        suspend fun offered(role: ActingRole, me: dev.omni.pilot.api.model.Me, json: String): Boolean {
            val f = FakeApi()
            f.on("GET", PATH, Answer.ok(json))
            val v = AppointmentDetailViewModel(f.api, ActingContext(f.api, "b1", role, me), "a1", { _ -> true }, CoroutineScope(Dispatchers.Unconfined))
            v.load()
            return v.askNoChargeOffered
        }
        val both = MemberFixtures.meAllowing(ActingRole.manager, "credits.cancel_no_charge", "credits.request_no_charge")
        assertFalse("a manager returns it directly", offered(ActingRole.manager, both, appt()))
        assertFalse("a consultant meeting", offered(ActingRole.trainer, asker, appt(kind = "consultant")))
        assertFalse("an override-funded session", offered(ActingRole.trainer, asker, appt(credit = """{"source":"manager_override","returned":false}""")))
        assertFalse("a role without the request permission", offered(ActingRole.receptionist, MemberFixtures.meAllowing(ActingRole.receptionist), appt()))
        assertTrue(offered(ActingRole.trainer, asker, appt()))
    }
}
