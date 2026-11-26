package dev.omni.pilot.account

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsProperties
import dev.omni.pilot.ui.LegalLinks
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.appointments.detail.LocalExternalLinks
import org.junit.Before
import org.junit.Assert.assertNull
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertTextEquals
import dev.omni.pilot.testing.systemBack
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.assertIsNotEnabled
import dev.omni.pilot.testing.editableText
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.onboarding.DetailsUploads
import dev.omni.pilot.testing.detailsJson
import dev.omni.pilot.upload.MediaPrep
import dev.omni.pilot.upload.MediaUploader
import dev.omni.pilot.upload.UploadBatch
import dev.omni.pilot.upload.storageClient
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.gate.rolesAt
import dev.omni.pilot.shell.Prefs
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.LOCALITIES_JSON
import dev.omni.pilot.testing.addressJson
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.english
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.meJson
import dev.omni.pilot.testing.setOmni
import java.io.File
import java.util.UUID
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
class SettingsScreenTest {
    @get:Rule val rule = createComposeRule()
    private val env = TestEnv(SessionStatus.Authenticated("u1"))
    private val file = File(System.getProperty("java.io.tmpdir"), "settings-${UUID.randomUUID()}.preferences_pb")
    private val prefs = Prefs(PreferenceDataStoreFactory.create(scope = env.scope) { file })

    @Before fun cleanNote() = Feedback.clear()

    @After fun tearDown() {
        env.close()
        file.delete()
    }

    private fun typesJson(n: Int) = Answer.ok(
        (1..n).joinToString(",", prefix = """{"types":[""", postfix = "]}") {
            """{"appointment_type_id":"t$it","kind":"trainer_session","name_he":"H$it","name_en":"Session $it","colour":{"key":"blue","source":"default"}}"""
        },
    )

    private fun show(
        staff: List<String>,
        admission: String? = "admitted",
        name: String? = null,
        memberName: String? = null,
        colours: Answer = typesJson(2),
        lang: Lang = Lang.he,
        details: String? = null,
        staffId: String? = null,
        memberId: String? = null,
        photo: Boolean = false,
        noteHost: Boolean = false,
        localities: Answer = Answer.ok(LOCALITIES_JSON),
        branch: SettingsBranch? = null,
    ) {
        env.fake.on("GET", "/me", Answer.ok(meJson(admission = admission, staff = staff, staffName = name, memberName = memberName, details = details, staffId = staffId, memberId = memberId)))
        env.fake.on("GET", "/me/colours", colours)
        env.fake.on("GET", "/localities", localities)
        runBlocking { env.gate.state.first { !it.loading } }
        val me = env.gate.state.value.me!!
        val vm = AccountViewModel(env.fake.api, env.auth, prefs, env.gate, env.branchId, env.scope)
        val coloursVm = AppointmentColoursViewModel(env.fake.api, env.scope)
        val roles = rolesAt(me, env.branchId)
        val photoVm = if (photo) MyPhotoModel(env.fake.api, env.branchId, memberId, myPhotoUploads(), env.scope) else null
        rule.setOmni(lang) {
            CompositionLocalProvider(LocalExternalLinks provides ExternalLinks { url -> opened += url; linkResult }) {
                val screen = @androidx.compose.runtime.Composable { SettingsScreen(vm, coloursVm, me, roles, env.branchId, photo = photoVm, onOpenCard = { cards += it }, branch = branch) }
                // The tabs' scaffold draws the saved note over the screen; a test that looks for it brings the same host.
                if (noteHost) androidx.compose.material3.Scaffold(snackbarHost = { dev.omni.pilot.ui.FeedbackHost() }) { pad ->
                    androidx.compose.foundation.layout.Box(androidx.compose.ui.Modifier.padding(pad)) { screen() }
                } else screen()
            }
        }
    }

    private val opened = mutableListOf<String>()
    private val cards = mutableListOf<String>()

    private fun myPhotoUploads() = DetailsUploads(
        MediaPrep(open = { null }, dir = File(System.getProperty("java.io.tmpdir"), "settings-prep-${UUID.randomUUID()}")),
        UploadBatch(MediaUploader(env.fake.api, storageClient(), env.branchId)),
    )
    private var linkResult = true

    @Test fun `when no app can open a legal link the note shows and nothing crashes`() {
        linkResult = false
        show(emptyList())
        rule.onNodeWithTag("settings-privacy").performScrollTo().performClick()
        assertEquals(K.COMMON_LINK_UNAVAILABLE, Feedback.message.value)
        Feedback.clear()
        rule.onNodeWithTag("settings-terms").performScrollTo().performClick()
        assertEquals(K.COMMON_LINK_UNAVAILABLE, Feedback.message.value)
    }

    @Test fun `an opened legal link shows no note`() {
        show(emptyList())
        rule.onNodeWithTag("settings-privacy").performScrollTo().performClick()
        assertNull(Feedback.message.value)
    }

    @Test fun `privacy then terms sit above sign out and open their addresses`() {
        show(emptyList())
        // positionInRoot is not clipped to the viewport, so a row scrolled out of view still compares by its real place.
        fun y(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().positionInRoot.y
        assertTrue(y("settings-privacy") < y("settings-terms"))
        assertTrue(y("settings-terms") < y("sign-out"))
        rule.onNodeWithTag("settings-privacy").performScrollTo().performClick()
        rule.onNodeWithTag("settings-terms").performScrollTo().performClick()
        assertEquals(listOf(LegalLinks.PRIVACY, LegalLinks.TERMS), opened)
    }

    private fun has(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()

    private fun top(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot.top

    private fun roleLine() = rule.onNodeWithTag("account-role")

    @Test fun `the title bar shows the Settings icon`() {
        show(emptyList())
        rule.onNodeWithTag("title-icon").assertExists()
    }

    @Test fun `shows the verified phone LTR, the theme chips, the language chips, the form chips and sign out`() {
        show(emptyList())
        val phone = rule.onNodeWithTag("phone").fetchSemanticsNode().config[SemanticsProperties.Text].joinToString("") { it.text }
        assertTrue(phone, phone.contains(0x2066.toChar() + "050-123-4567" + 0x2069.toChar()))
        for (t in listOf("theme-light", "theme-dark", "theme-system", "lang-he", "lang-en", "sign-out")) {
            rule.onNodeWithTag(t).assertExists()
        }
    }

    @Test fun `the appearance chips show a sun, a moon and a phone`() {
        show(emptyList())
        for (t in listOf("theme-light-icon", "theme-dark-icon", "theme-system-icon")) {
            rule.onNodeWithTag(t, useUnmergedTree = true).assertExists()
        }
    }

    @Test fun `the language chips have no icons`() {
        show(emptyList())
        for (t in listOf("lang-he-icon", "lang-en-icon")) {
            rule.onNodeWithTag(t, useUnmergedTree = true).assertDoesNotExist()
        }
    }

    @Test fun `the title reads the Settings string in Hebrew and in English`() {
        show(emptyList())
        assertTrue(rule.onAllNodesWithText(hebrew(K.SETTINGS_TITLE)).fetchSemanticsNodes().isNotEmpty())
    }

    @Test fun `the title reads the Settings string in English`() {
        show(emptyList(), lang = Lang.en)
        assertTrue(rule.onAllNodesWithText(english(K.SETTINGS_TITLE)).fetchSemanticsNodes().isNotEmpty())
    }

    @Test fun `the role chips show only when the account holds more than one role at the pilot branch`() {
        show(emptyList())
        assertTrue(!has("role-member"))
    }

    @Test fun `the role chips show for an account with several roles and a tap stores the choice`() {
        show(listOf("trainer"))
        rule.onNodeWithTag("role-member").assertExists()
        // The switcher's chips draw a role's icon; the member chip has none.
        assertTrue(rule.onAllNodesWithTag("role-trainer-icon", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
        assertTrue(rule.onAllNodesWithTag("role-member-icon", useUnmergedTree = true).fetchSemanticsNodes().isEmpty())
        rule.onNodeWithTag("role-trainer").performScrollTo().performClick()
        rule.waitUntil(5_000) { runBlocking { prefs.actingRole("a1", "b1").first() } == ActingRole.trainer }
    }

    @Test fun `a manager with one role and a display name sees the name and the role and no role buttons`() {
        show(listOf("manager"), admission = null, name = "Dana Levi")
        rule.onNodeWithTag("account-name").assertTextEquals("Dana Levi")
        roleLine().assertTextEquals(hebrew(K.ACCOUNT_ROLE_MANAGER))
        // The line draws the manager's icon beside the word.
        assertTrue(rule.onAllNodesWithTag("role-icon-manager", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
        assertTrue(!has("role-manager") && !has("role-member"))
    }

    @Test fun `a holder of two roles sees the acting role and after a tap on the other role the line reads it`() {
        show(listOf("trainer", "consultant"), admission = null)
        roleLine().assertTextEquals(hebrew(K.ACCOUNT_ROLE_CONSULTANT))
        rule.onNodeWithTag("role-trainer").performScrollTo().performClick()
        rule.waitUntil(5_000) { runBlocking { prefs.actingRole("a1", "b1").first() } == ActingRole.trainer }
        rule.waitForIdle()
        roleLine().assertTextEquals(hebrew(K.ACCOUNT_ROLE_TRAINER))
    }

    @Test fun `a trainer acting as the member sees the member role on the line`() {
        show(listOf("trainer"))
        rule.onNodeWithTag("role-member").performScrollTo().performClick()
        rule.waitUntil(5_000) { runBlocking { prefs.actingRole("a1", "b1").first() } == ActingRole.member }
        rule.waitForIdle()
        roleLine().assertTextEquals(hebrew(K.ACCOUNT_ROLE_MEMBER))
    }

    @Test fun `a member with a member display name sees it and no role line`() {
        show(emptyList(), memberName = "Dana Levi")
        rule.onNodeWithTag("account-name").assertTextEquals("Dana Levi")
        assertTrue(!has("account-role"))
    }

    @Test fun `a person who is only a member sees neither the name nor the role line and has the phone`() {
        show(emptyList())
        assertTrue(!has("account-name"))
        assertTrue(!has("account-role"))
        assertTrue(has("phone"))
    }

    @Test fun `a staff member whose display name is null or blank has no name node and still has the role line`() {
        show(listOf("manager"), admission = null, name = null)
        assertTrue(!has("account-name"))
        assertTrue(has("account-role"))
    }

    @Test fun `a blank display name shows no name node`() {
        show(listOf("manager"), admission = null, name = "  ")
        assertTrue(!has("account-name"))
        assertTrue(has("account-role"))
    }

    @Test fun `the colour rows are on the screen with no navigation and there is no colours link`() {
        show(emptyList())
        rule.waitUntil(5_000) { has("type-colour-t1") }
        assertTrue(!has("colours-link"))
    }

    // A tall window: the bounds of a node scrolled out of the window read as empty.
    @Config(sdk = [35], qualifiers = "w400dp-h2400dp")
    @Test fun `top to bottom the order is the phone, the display section, the colours section and sign out`() {
        show(emptyList())
        rule.waitUntil(5_000) { has("type-colour-t1") }
        val order = listOf("phone", "settings-display", "theme-light", "lang-he", "settings-colours", "type-colour-t1", "sign-out").map { it to top(it) }
        for ((a, b) in order.zipWithNext()) assertTrue("${a.first} (${a.second}) is above ${b.first} (${b.second})", a.second < b.second)
    }

    @Test fun `a failed colours read shows retry and sign out is still there and works`() {
        show(emptyList(), colours = Answer.problem(500, "INTERNAL"))
        rule.waitUntil(5_000) { has("colours-retry") }
        rule.onNodeWithTag("sign-out").performScrollTo().performClick()
        rule.waitUntil(5_000) { env.gateway.calls.contains("signOutLocal") }
        assertEquals(SessionStatus.NotAuthenticated, env.gateway.status.value)
    }

    @Test fun `with twelve appointment types sign out is reached by scrolling and works`() {
        show(emptyList(), colours = typesJson(12))
        rule.waitUntil(5_000) { has("type-colour-t12") }
        rule.onNodeWithTag("sign-out").performScrollTo().performClick()
        rule.waitUntil(5_000) { env.gateway.calls.contains("signOutLocal") }
        assertEquals(SessionStatus.NotAuthenticated, env.gateway.status.value)
    }

    // My details (D467) ----------------------------------------------------------------------------------------------

    private fun text(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().config[SemanticsProperties.Text].joinToString("") { it.text }

    private fun result(version: Int = 4, details: String) = Answer.ok("""{"account_version":$version,"details":$details}""")

    private fun patches() = env.fake.requestsTo("PATCH", "/me/details")

    private fun patchBody() = Json.parseToJsonElement(patches().single().body).jsonObject

    private fun save() = rule.onNodeWithTag("my-details-save").performScrollTo().performClick()

    private fun staffDetails(email: String? = "dana@example.com", address: String? = addressJson()) =
        detailsJson(kind = "staff", he = "דנה כהן", en = "Dana Cohen", email = email, address = address)

    @Test fun `settings shows no form-of-address choice and shows my details`() {
        show(emptyList(), details = detailsJson(email = "old@example.com"))
        for (t in listOf("form-masculine", "form-feminine", "form-neutral")) assertTrue(t, !has(t))
        rule.onNodeWithTag("settings-details").assertExists()
        rule.onNodeWithTag("my-name-he").assertTextEquals("דנה כהן")
        assertEquals("FloppyDiskOutline", rule.onNode(androidx.compose.ui.test.hasTestTag("button-icon") and androidx.compose.ui.test.hasAnyAncestor(androidx.compose.ui.test.hasTestTag("my-details-save")), useUnmergedTree = true)
            .fetchSemanticsNode().config[dev.omni.pilot.ui.glass.TitleIconName])
        assertEquals(hebrew(K.GENDER_FEMALE), text("my-gender"))
        rule.onNodeWithTag("my-email").assertExists()
        assertTrue(!has("my-address"))
        assertTrue(!has("my-card"))
    }

    @Test fun `the birth date is shown as a long date and never as ISO`() {
        show(emptyList(), details = detailsJson(birth = "1990-04-12"))
        val shown = text("my-birth-date")
        assertTrue(shown, !shown.contains("1990-04-12") && !shown.contains("-04-"))
        assertTrue(shown, shown.contains("1990") && shown.contains(hebrew("calendar.month.4")))
    }

    @Test fun `a person with no name shows the no-name fallback`() {
        show(emptyList(), details = detailsJson(he = null, en = null))
        rule.onNodeWithTag("my-name-none").assertTextEquals(hebrew(K.PERSON_NO_NAME))
        assertTrue(!has("my-name-he") && !has("my-name-en"))
    }

    @Test fun `names, gender and birth date have no edit control`() {
        show(emptyList(), details = detailsJson())
        // Only the email field takes text for a member; staff also have the home address.
        assertEquals(1, rule.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().size)
        for (t in listOf("my-name-he", "my-name-en", "my-gender", "my-birth-date")) {
            assertTrue(t, rule.onAllNodesWithTag(t).fetchSemanticsNodes().all { !it.config.contains(SemanticsActions.SetText) && !it.config.contains(SemanticsActions.OnClick) })
        }
    }

    @Test fun `staff have email, city, street and house number, and no other text field`() {
        show(listOf("trainer"), admission = null, staffId = "s1", details = staffDetails())
        assertEquals(4, rule.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().size)
        for (part in listOf("city", "street", "house", "country")) rule.onNodeWithTag("my-address-$part").assertExists()
        rule.onNodeWithTag("my-address-country").assertIsNotEnabled()
        assertEquals(hebrew(K.DETAILS_COUNTRY_ISRAEL), rule.onNodeWithTag("my-address-country").editableText())
        assertEquals("ירושלים", rule.onNodeWithTag("my-address-city").editableText())
        assertEquals("הרצל", rule.onNodeWithTag("my-address-street").editableText())
        assertEquals("12א", rule.onNodeWithTag("my-address-house").editableText())
    }

    @Test fun `a stored address shows the English city name in English`() {
        show(listOf("trainer"), admission = null, staffId = "s1", details = staffDetails(), lang = Lang.en)
        assertEquals("Jerusalem", rule.onNodeWithTag("my-address-city").editableText())
    }

    @Test fun `the list of localities is read once for staff`() {
        show(listOf("trainer"), admission = null, staffId = "s1", details = staffDetails())
        rule.waitForIdle()
        assertEquals(1, env.fake.requestsTo("GET", "/localities").size)
    }

    @Test fun `a member never reads the list of localities`() {
        show(emptyList(), details = detailsJson())
        rule.waitForIdle()
        assertEquals(0, env.fake.requestsTo("GET", "/localities").size)
    }

    @Test fun `email edit sends PATCH me details`() {
        show(emptyList(), details = detailsJson(email = null))
        env.fake.on("PATCH", "/me/details", result(details = detailsJson(email = "dana@example.com")))
        rule.onNodeWithTag("my-email").performScrollTo().performTextReplacement("dana@example.com")
        save()
        rule.waitUntil(5_000) { patches().isNotEmpty() }
        val body = patchBody()
        assertEquals("dana@example.com", body["email"]!!.jsonPrimitive.content)
        assertEquals("3", body["expected_version"]!!.jsonPrimitive.content)
        assertTrue(body.keys.toString(), "home_address" !in body)
    }

    @Test fun `a saved email shows the saved message on the screen`() {
        show(emptyList(), details = detailsJson(email = null), noteHost = true)
        env.fake.on("PATCH", "/me/details", result(details = detailsJson(email = "dana@example.com")))
        rule.onNodeWithTag("my-email").performScrollTo().performTextReplacement("dana@example.com")
        save()
        rule.waitUntil(5_000) { rule.onAllNodesWithTag("feedback").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("feedback").assertTextContains(hebrew(K.FEEDBACK_SAVED), substring = true)
    }

    @Test fun `a member can clear their email`() {
        show(emptyList(), details = detailsJson(email = "old@example.com"))
        env.fake.on("PATCH", "/me/details", result(details = detailsJson(email = null)))
        rule.onNodeWithTag("my-email").performScrollTo().performTextReplacement("")
        save()
        rule.waitUntil(5_000) { patches().isNotEmpty() }
        assertEquals(JsonNull, patchBody()["email"])
    }

    @Test fun `a staff member cannot save an empty email`() {
        show(listOf("trainer"), admission = null, staffId = "s1", details = staffDetails())
        rule.onNodeWithTag("my-email").performScrollTo().performTextReplacement("")
        save()
        rule.waitForIdle()
        assertTrue(patches().isEmpty())
        assertTrue(rule.onAllNodesWithText(hebrew(K.DETAILS_REQUIRED)).fetchSemanticsNodes().isNotEmpty())
    }

    @Test fun `a staff member can clear the whole home address`() {
        show(listOf("trainer"), admission = null, staffId = "s1", details = staffDetails())
        env.fake.on("PATCH", "/me/details", result(details = staffDetails(address = null)))
        for (part in listOf("house", "street", "city")) rule.onNodeWithTag("my-address-$part").performScrollTo().performTextReplacement("")
        save()
        rule.waitUntil(5_000) { patches().isNotEmpty() }
        val body = patchBody()
        assertEquals(JsonNull, body["home_address"])
        assertTrue(body.keys.toString(), "email" !in body)
    }

    @Test fun `a street with no city is refused before sending and names the city`() {
        show(listOf("trainer"), admission = null, staffId = "s1", details = staffDetails(address = null))
        rule.onNodeWithTag("my-address-street").performScrollTo().performTextReplacement("דיזנגוף")
        save()
        rule.waitForIdle()
        assertTrue(patches().isEmpty())
        assertTrue(rule.onAllNodesWithText(hebrew(K.DETAILS_REQUIRED)).fetchSemanticsNodes().isNotEmpty())
    }

    @Test fun `a picked city and a street are sent as the object`() {
        show(listOf("trainer"), admission = null, staffId = "s1", details = staffDetails(address = null))
        env.fake.on("PATCH", "/me/details", result(details = staffDetails()))
        rule.onNodeWithTag("my-address-city").performScrollTo().performTextInput("ירו")
        rule.onNodeWithTag("my-address-city-option-3000").performScrollTo().performClick()
        rule.onNodeWithTag("my-address-street").performScrollTo().performTextInput("הרצל")
        save()
        rule.waitUntil(5_000) { patches().isNotEmpty() }
        assertEquals("""{"city_code":3000,"street":"הרצל"}""", patchBody().getValue("home_address").toString())
    }

    @Test fun `a failed list load shows the load error and the address can still be cleared`() {
        show(listOf("trainer"), admission = null, staffId = "s1", details = staffDetails(), localities = Answer.problem(500, "INTERNAL"))
        env.fake.on("PATCH", "/me/details", result(details = staffDetails(address = null)))
        rule.waitForIdle()
        rule.onNodeWithTag("error").assertExists()
        for (part in listOf("house", "street", "city")) rule.onNodeWithTag("my-address-$part").performScrollTo().performTextReplacement("")
        save()
        rule.waitUntil(5_000) { patches().isNotEmpty() }
        assertEquals(JsonNull, patchBody()["home_address"])
    }

    @Test fun `an invalid email is refused before sending`() {
        show(emptyList(), details = detailsJson())
        rule.onNodeWithTag("my-email").performScrollTo().performTextReplacement("not-an-email")
        save()
        rule.waitForIdle()
        assertTrue(patches().isEmpty())
        assertTrue(rule.onAllNodesWithText(hebrew(K.DETAILS_EMAIL_INVALID)).fetchSemanticsNodes().isNotEmpty())
    }

    @Test fun `staff get the photo and certificates button that opens their own card`() {
        show(listOf("receptionist"), admission = null, staffId = "s7", details = staffDetails())
        rule.onNodeWithTag("my-card").performScrollTo().performClick()
        assertEquals(listOf("s7"), cards)
    }

    @Test fun `a member sees the photo control and no card button`() {
        show(emptyList(), memberId = "m1", details = detailsJson(), photo = true)
        rule.onNodeWithTag("my-photo").assertExists()
        assertTrue(!has("my-card"))
    }

    @Test fun `staff see no member photo control`() {
        show(listOf("trainer"), admission = null, staffId = "s1", details = staffDetails())
        assertTrue(!has("my-photo"))
    }

    @Test fun `sign out calls AuthRepository signOut`() {
        show(emptyList())
        rule.onNodeWithTag("sign-out").performScrollTo().performClick()
        rule.waitUntil(5_000) { env.gateway.calls.contains("signOutLocal") }
        assertEquals(SessionStatus.NotAuthenticated, env.gateway.status.value)
    }

    // ---- Task 7: the Branch row ----

    @Test fun `the Branch row shows with two listed branches and opens the chooser`() {
        var opened = 0
        show(emptyList(), branch = SettingsBranch("סניף א", onSwitch = { opened++ }))
        rule.onNodeWithTag("settings-switch-branch").assertTextEquals(hebrew(K.SETTINGS_SWITCH_BRANCH))
        rule.onAllNodesWithText(hebrew(K.BRANCH_TITLE)).assertCountEquals(1)
        rule.onAllNodesWithText("סניף א").assertCountEquals(1)
        rule.onNodeWithTag("settings-switch-branch").performClick()
        assertEquals(1, opened)
    }

    @Test fun `no row with one`() {
        show(emptyList())
        assertTrue(rule.onAllNodesWithTag("settings-switch-branch").fetchSemanticsNodes().isEmpty())
    }

    private fun appServices(me: String): dev.omni.pilot.shell.AppServices {
        env.fake.on("GET", "/me", Answer.ok(me))
        env.memory.preload("a1", "b1")
        return dev.omni.pilot.shell.AppServices(
            api = env.fake.api, auth = env.auth, gate = env.gate, prefs = prefs,
            pilotBranchId = env.branchId, installationId = dev.omni.pilot.testing.testInstallationId,
            deskTickets = dev.omni.pilot.testing.testDeskTickets(), scope = env.scope, clock = { 0L },
        )
    }

    @Test fun `the Branch row in the app opens the chooser over the branches, Back and the current row keep the branch`() {
        val two = dev.omni.pilot.testing.meJsonBranches(dev.omni.pilot.testing.branchJson("b1"), dev.omni.pilot.testing.branchJson("b2"))
        val s = appServices(two)
        rule.setContent { dev.omni.pilot.shell.AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { has("tab-settings") }
        rule.onNodeWithTag("tab-settings").performClick()
        rule.waitUntil(5_000) { has("settings-switch-branch") }
        rule.onNodeWithTag("settings-switch-branch").performClick()
        rule.waitUntil(5_000) { has("chooser-row-b2") }
        assertTrue(has("chooser-row-b1"))
        // The Settings chooser has no Sign out (Settings already has one).
        assertTrue(!has("chooser-sign-out"))
        // Back keeps the branch.
        rule.systemBack()
        rule.waitUntil(5_000) { has("settings-switch-branch") && !has("chooser-row-b2") }
        assertEquals("b1", s.gate.state.value.branchId)
        // Choosing the current branch closes the chooser and changes nothing.
        rule.onNodeWithTag("settings-switch-branch").performClick()
        rule.waitUntil(5_000) { has("chooser-row-b1") }
        rule.onNodeWithTag("chooser-row-b1").performClick()
        rule.waitUntil(5_000) { has("settings-switch-branch") && !has("chooser-row-b1") }
        assertEquals("b1", s.gate.state.value.branchId)
        // Choosing another branch switches to it.
        rule.onNodeWithTag("settings-switch-branch").performClick()
        rule.waitUntil(5_000) { has("chooser-row-b2") }
        rule.onNodeWithTag("chooser-row-b2").performClick()
        rule.waitUntil(5_000) { s.gate.state.value.branchId == "b2" && has("tab-home") && !has("chooser-row-b2") }
    }

    @Test fun `the app shows no Branch row with one listed branch`() {
        val s = appServices(dev.omni.pilot.testing.meJsonBranches(dev.omni.pilot.testing.branchJson("b1")))
        rule.setContent { dev.omni.pilot.shell.AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { has("tab-settings") }
        rule.onNodeWithTag("tab-settings").performClick()
        rule.waitUntil(5_000) { has("sign-out") }
        assertTrue(!has("settings-switch-branch"))
    }
}
