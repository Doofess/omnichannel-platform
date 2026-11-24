package dev.omni.pilot.account

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.members.MemberChanges
import dev.omni.pilot.requests.RequestChanges
import dev.omni.pilot.shell.Prefs
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.LOCALITIES_JSON
import dev.omni.pilot.testing.addressJson
import dev.omni.pilot.ui.AddressDraft
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.detailsJson
import dev.omni.pilot.testing.meJson
import java.io.File
import java.util.UUID
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class AccountViewModelTest {
    private val env = TestEnv(SessionStatus.Authenticated("u1"))
    private val file = File(System.getProperty("java.io.tmpdir"), "acct-vm-${UUID.randomUUID()}.preferences_pb")
    private val prefs = Prefs(PreferenceDataStoreFactory.create(scope = env.scope) { file })
    private val patch = "/me/preferences"
    private val saved = Answer.ok("""{"language":"en","form_of_address":"feminine","version":5,"updated_at":"2026-10-29T08:00:00Z"}""")

    @After fun tearDown() {
        env.close()
        file.delete()
    }

    private var version = 3
    private var meFails = false
    private var details: String? = null

    private fun vm(): AccountViewModel {
        env.fake.on("GET", "/me") { if (meFails) Answer.problem(500, "INTERNAL") else Answer.ok(meJson(version = version, details = details)) }
        runBlocking { env.gate.state.first { !it.loading } }
        return AccountViewModel(env.fake.api, env.auth, prefs, env.gate, env.branchId, env.scope)
    }

    private fun sentVersions() = env.fake.requestsTo("PATCH", patch).map {
        Json.parseToJsonElement(it.body).jsonObject["expected_version"]!!.jsonPrimitive.content
    }

    @Test fun `role and setRole follow the current account and branch`() = runBlocking {
        val v = vm()
        assertEquals(null, v.role.first())
        v.setRole(ActingRole.trainer)
        // Written for the gate's account and branch (the build branch while Home is the only branch there is).
        assertEquals(ActingRole.trainer, prefs.actingRole("a1", "b1").first())
        assertEquals(null, prefs.actingRole("a1", "b2").first())
        assertEquals(null, prefs.actingRole("a2", "b1").first())
        assertEquals(ActingRole.trainer, v.role.first())
        // Another account on the same phone has its own role, and the flow follows the gate's account.
        prefs.setActingRole("a2", "b1", ActingRole.manager)
        assertEquals(ActingRole.trainer, v.role.first())
        env.fake.on("GET", "/me") { Answer.ok(meJson(version = version).replace("\"account_id\":\"a1\"", "\"account_id\":\"a2\"")) }
        env.gate.refreshMe()
        assertEquals(ActingRole.manager, v.role.first())
    }

    @Test fun `a saved language change tells every list of names to read again`() = runBlocking {
        env.fake.on("PATCH", patch, saved)
        val v = vm()
        val members = MemberChanges.version.value
        val appointments = AppointmentChanges.version.value
        val requests = RequestChanges.version.value
        v.setLanguage(Lang.en)
        assertEquals(null, v.state.value.error)
        // Names come from the server in the reader's language (L16): members, the calendar and appointment pages, and requests.
        assertEquals(members + 1, MemberChanges.version.value)
        assertEquals(appointments + 1, AppointmentChanges.version.value)
        assertEquals(requests + 1, RequestChanges.version.value)
    }

    @Test fun `a refused language change announces nothing`() = runBlocking {
        env.fake.on("PATCH", patch, Answer.NetworkFailure)
        val v = vm()
        val appointments = AppointmentChanges.version.value
        val requests = RequestChanges.version.value
        v.setLanguage(Lang.en)
        assertNotNull(v.state.value.error)
        assertEquals(appointments, AppointmentChanges.version.value)
        assertEquals(requests, RequestChanges.version.value)
    }

    @Test fun `a retry after a lost answer reuses the idempotency key`() = runBlocking {
        env.fake.on("PATCH", patch, Answer.NetworkFailure, saved)
        val v = vm()
        v.setLanguage(Lang.en)
        assertNotNull(v.state.value.error)
        v.setLanguage(Lang.en)
        val keys = env.fake.requestsTo("PATCH", patch).map { it.headers["idempotency-key"] }
        assertEquals(2, keys.size)
        assertEquals(keys[0], keys[1])
    }

    @Test fun `after a conflict whose re-read failed the old version is not sent again`() = runBlocking {
        env.fake.on("PATCH", patch, Answer.problem(409, "VERSION_CONFLICT", "\"current_version\":4"), saved)
        val v = vm()
        // The server moved on to 4, but the account cannot be read again.
        meFails = true
        v.setLanguage(Lang.en)
        assertEquals(listOf("3"), sentVersions())
        assertNotNull(v.state.value.error)
        // A press while the account is still unreadable sends nothing.
        v.setLanguage(Lang.en)
        assertEquals(listOf("3"), sentVersions())
        assertNotNull(v.state.value.error)
        // Read again: the press sends the new version, under a new key.
        meFails = false
        version = 4
        v.setLanguage(Lang.en)
        assertEquals(listOf("3", "4"), sentVersions())
        val keys = env.fake.requestsTo("PATCH", patch).map { it.headers["idempotency-key"] }
        assertNotEquals(keys[0], keys[1])
    }

    @Test fun `a second conflict on the automatic retry is remembered as refused`() = runBlocking {
        val conflict = Answer.problem(409, "VERSION_CONFLICT", "\"current_version\":4")
        env.fake.on("PATCH", patch, conflict, conflict, saved)
        val v = vm()
        // The server moved to 4 before the press; the retry at 4 is refused too.
        version = 4
        v.setLanguage(Lang.en)
        assertEquals(listOf("3", "4"), sentVersions())
        assertNotNull(v.state.value.error)
        // The account still reads 4: nothing is sent again.
        v.setLanguage(Lang.en)
        assertEquals(listOf("3", "4"), sentVersions())
        assertNotNull(v.state.value.error)
        // A new version is sent.
        version = 5
        v.setLanguage(Lang.en)
        assertEquals(listOf("3", "4", "5"), sentVersions())
    }

    private val contact = "/me/details"
    private fun contactResult(v: Int = 4) = Answer.ok("""{"account_version":$v,"details":${detailsJson(email = "new@example.com")}}""")
    private fun contactVersions() = env.fake.requestsTo("PATCH", contact).map {
        Json.parseToJsonElement(it.body).jsonObject["expected_version"]!!.jsonPrimitive.content
    }

    @Test fun `a contact save that meets a version conflict reads me again once and retries with the fresh version`() = runBlocking {
        details = detailsJson(email = "old@example.com")
        env.fake.on("PATCH", contact, Answer.problem(409, "VERSION_CONFLICT", "\"current_version\":4"), contactResult(5))
        val v = vm()
        version = 4
        v.saveContact("new@example.com", AddressDraft.Empty)
        assertEquals(listOf("3", "4"), contactVersions())
        assertEquals(null, v.state.value.error)
        val keys = env.fake.requestsTo("PATCH", contact).map { it.headers["idempotency-key"] }
        assertNotEquals(keys[0], keys[1])
    }

    @Test fun `a second conflict is not retried again`() = runBlocking {
        details = detailsJson(email = "old@example.com")
        val conflict = Answer.problem(409, "VERSION_CONFLICT", "\"current_version\":4")
        env.fake.on("PATCH", contact, conflict, conflict, contactResult(5))
        val v = vm()
        version = 4
        v.saveContact("new@example.com", AddressDraft.Empty)
        assertEquals(listOf("3", "4"), contactVersions())
        assertNotNull(v.state.value.error)
    }

    @Test fun `a saved contact refreshes me so the screen shows the stored value`() = runBlocking {
        details = detailsJson(email = "old@example.com")
        env.fake.on("PATCH", contact, contactResult())
        val v = vm()
        details = detailsJson(email = "new@example.com")
        version = 4
        v.saveContact("new@example.com", AddressDraft.Empty)
        assertEquals("new@example.com", env.gate.state.value.me!!.details!!.email)
        assertEquals(true, v.state.value.saved)
    }

    @Test fun `a member with an email and a blank field clears it with an explicit null`() = runBlocking {
        details = detailsJson(email = "old@example.com")
        env.fake.on("PATCH", contact, contactResult())
        val v = vm()
        v.saveContact("  ", AddressDraft.Empty)
        val body = Json.parseToJsonElement(env.fake.requestsTo("PATCH", contact).single().body).jsonObject
        assertEquals(kotlinx.serialization.json.JsonNull, body["email"])
        assertEquals(null, v.state.value.error)
    }


    private val staffEmail = "a@b.co"
    private fun staffWith(address: String?) {
        details = detailsJson(kind = "staff", en = "Dana", email = staffEmail, address = address)
    }
    private fun patchBody() = Json.parseToJsonElement(env.fake.requestsTo("PATCH", contact).single().body).jsonObject
    private val herzl = AddressDraft(3000, "ירושלים", "הרצל", "12א")

    @Test fun `a staff member's empty email sends nothing and names the field`() = runBlocking {
        staffWith(addressJson())
        val v = vm()
        v.saveContact("", herzl)
        assertEquals(mapOf("email" to "details.required"), v.state.value.fieldErrors)
        assertEquals(0, env.fake.requestsTo("PATCH", contact).size)
    }

    @Test fun `clearing the whole address sends home_address null and nothing else`() = runBlocking {
        staffWith(addressJson())
        env.fake.on("PATCH", contact, contactResult())
        val v = vm()
        v.saveContact(staffEmail, AddressDraft.Empty)
        assertEquals(null, v.state.value.error)
        val body = patchBody()
        assertEquals(setOf("home_address", "expected_version"), body.keys)
        assertEquals(kotlinx.serialization.json.JsonNull, body["home_address"])
    }

    @Test fun `a full address goes out as the object`() = runBlocking {
        staffWith(null)
        env.fake.on("PATCH", contact, contactResult())
        val v = vm()
        v.saveContact(staffEmail, herzl)
        assertEquals("""{"city_code":3000,"street":"הרצל","house_number":"12א"}""", patchBody().getValue("home_address").toString())
    }

    @Test fun `on a legacy row an email change alone sends only the email`() = runBlocking {
        staffWith(addressJson(city = null, house = null))
        env.fake.on("PATCH", contact, contactResult())
        val v = vm()
        v.saveContact("new@example.com", AddressDraft(null, "", "הרצל", ""))
        assertEquals(null, v.state.value.error)
        assertEquals(setOf("email", "expected_version"), patchBody().keys)
    }

    @Test fun `a broken tree sends nothing and names the city`() = runBlocking {
        staffWith(addressJson(city = null, house = null))
        val v = vm()
        v.saveContact(staffEmail, AddressDraft(null, "", "דיזנגוף", ""))
        assertEquals(mapOf("city_code" to "details.required"), v.state.value.fieldErrors)
        v.saveContact(staffEmail, AddressDraft(null, "", "", "5"))
        assertEquals(mapOf("city_code" to "details.required", "street" to "details.required"), v.state.value.fieldErrors)
        assertEquals(0, env.fake.requestsTo("PATCH", contact).size)
    }

    @Test fun `city text that was typed and not picked is an error`() = runBlocking {
        staffWith(null)
        val v = vm()
        v.saveContact(staffEmail, AddressDraft(null, "ירוש", "", ""))
        assertEquals(mapOf("city_code" to "details.required"), v.state.value.fieldErrors)
        assertEquals(0, env.fake.requestsTo("PATCH", contact).size)
    }

    @Test fun `text that names exactly one city picks it on save`() = runBlocking {
        staffWith(null)
        env.fake.on("GET", "/localities", Answer.ok(LOCALITIES_JSON))
        env.fake.on("PATCH", contact, contactResult())
        val v = vm()
        v.loadLocalities()
        v.saveContact(staffEmail, AddressDraft(null, " ירושלים ", "הרצל", ""))
        assertEquals(null, v.state.value.error)
        assertEquals("""{"city_code":3000,"street":"הרצל"}""", patchBody().getValue("home_address").toString())
    }

    @Test fun `a failed list load leaves the address fields usable and clearing possible`() = runBlocking {
        staffWith(addressJson())
        env.fake.on("GET", "/localities", Answer.problem(500, "INTERNAL"))
        env.fake.on("PATCH", contact, contactResult())
        val v = vm()
        v.loadLocalities()
        assertNotNull(v.state.value.error)
        assertEquals(null, v.localities.value)
        v.saveContact(staffEmail, AddressDraft.Empty)
        assertEquals(kotlinx.serialization.json.JsonNull, patchBody()["home_address"])
    }

    @Test fun `an address is never sent for a member`() = runBlocking {
        details = detailsJson(email = null)
        env.fake.on("PATCH", contact, contactResult())
        val v = vm()
        v.saveContact("new@example.com", AddressDraft(3000, "ירושלים", "הרצל", "1"))
        assertEquals(setOf("email", "expected_version"), patchBody().keys)
    }
}
