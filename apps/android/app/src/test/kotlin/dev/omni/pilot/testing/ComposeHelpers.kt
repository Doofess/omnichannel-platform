package dev.omni.pilot.testing

import android.content.Context
import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.unit.LayoutDirection
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.rules.ActivityScenarioRule
import dev.omni.pilot.auth.AuthRepository
import dev.omni.pilot.auth.FakeAuthGateway
import dev.omni.pilot.auth.FakeSecretBox
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.auth.SessionStore
import dev.omni.pilot.gate.BranchMemory
import dev.omni.pilot.gate.GateViewModel
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.ui.theme.OmniTheme
import dev.omni.pilot.ui.theme.ThemePreference
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel

/** The fake server, a scripted auth gateway and the real repository and gate over them. Needs a Robolectric runner. */
class TestEnv(initial: SessionStatus = SessionStatus.Authenticated("u1"), val branchId: String = "b1") {
    val fake = FakeApi()
    val gateway = FakeAuthGateway(initial)
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val store = SessionStore(
        ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("t-${UUID.randomUUID()}", Context.MODE_PRIVATE),
        FakeSecretBox(),
    )
    val auth: AuthRepository = AuthRepository(gateway, fake.api, store, { "11111111-2222-4333-8444-555555555555" }, scope)
        .also { repo ->
            fake.onProblem = { repo.onProblem(it) }
            fake.sessionStamp = { repo.sessionStamp }
        }

    /** The branch each account last used, in memory: a test preloads it and reads what the gate wrote. */
    val memory = InMemoryBranchMemory()

    /** Lazy: building the gate reads `/me` at once, so a test programs the fake first. */
    val gate: GateViewModel by lazy { GateViewModel(auth, fake.api, branchId, memory, scope) }

    fun close() = scope.cancel()
}

/** [BranchMemory] over a map; [writes] lists every `setLastBranch` as `account:branch`. */
class InMemoryBranchMemory : BranchMemory {
    private val map = java.util.concurrent.ConcurrentHashMap<String, String>()
    val writes: MutableList<String> = java.util.concurrent.CopyOnWriteArrayList()

    override suspend fun lastBranch(accountId: String): String? = map[accountId]

    override suspend fun setLastBranch(accountId: String, branchId: String) {
        writes += "$accountId:$branchId"
        map[accountId] = branchId
    }

    fun preload(accountId: String, branchId: String) {
        map[accountId] = branchId
    }
}

/** Asserts that [tag] is displayed, without scrolling, inside the page's pinned bar (`Screen(pinned = ...)`). */
fun ComposeContentTestRule.assertPinnedShown(tag: String) {
    onNode(androidx.compose.ui.test.hasTestTag(tag) and androidx.compose.ui.test.hasAnyAncestor(androidx.compose.ui.test.hasTestTag("screen-pinned")))
        .assertIsDisplayed()
}

/** Sets the content under the theme and strings the app root provides: Hebrew and RTL by default. */
fun ComposeContentTestRule.setOmni(lang: Lang = Lang.he, form: Form = Form.slash, content: @Composable () -> Unit) {
    setContent {
        OmniTheme(ThemePreference.light, if (lang == Lang.he) LayoutDirection.Rtl else LayoutDirection.Ltr) {
            CompositionLocalProvider(LocalStrings provides StringContext(lang, form)) { content() }
        }
    }
}

/** The catalog text a screen shows in Hebrew (slash form) unless said otherwise. */
fun hebrew(key: String, vararg args: Pair<String, Any>): String =
    Strings.t(key, StringContext(Lang.he, Form.slash), mapOf(*args))

/** The long date with its year ("30 באוקטובר 2027"), as the catalog template with the day and year isolated left to right. */
fun longDateWords(lang: Lang, year: Int, month: Int, day: Int): String {
    val ctx = StringContext(lang, Form.slash)
    return Strings.t(
        "calendar.longDate", ctx,
        mapOf("day" to "\u2066$day\u2069", "month" to Strings.t("calendar.month.$month", ctx), "year" to "\u2066$year\u2069"),
    )
}

fun english(key: String, vararg args: Pair<String, Any>): String =
    Strings.t(key, StringContext(Lang.en, Form.slash), mapOf(*args))

/** The text currently in an editable field. */
fun SemanticsNodeInteraction.editableText(): String =
    fetchSemanticsNode().config[SemanticsProperties.EditableText].text

/** `me` as the server sends it, for the shapes the gate tests need. */
fun meJson(
    version: Int = 3,
    profileRequired: Boolean = false,
    admission: String? = "admitted",
    staff: List<String> = emptyList(),
    branch: String = "b1",
    form: String? = null,
    language: String = "he",
    memberId: String? = null,
    /** `member_active` of the branch entry; null leaves it out. */
    memberActive: Boolean? = null,
    /** Give each staff role its appointment permissions (ROLE_PERMISSIONS of roles.ts) in `role_permissions`. */
    appointmentGrants: Boolean = false,
    /** With [appointmentGrants], also the tour permissions: read and manage for the manager family, read and manage_own for the receptionist. */
    tourGrants: Boolean = false,
    /** `staff_id` of the branch entry (the acting staff member's own id); null leaves it out. */
    staffId: String? = null,
    /** `staff_display_name` of the branch entry; null leaves it out. */
    staffName: String? = null,
    /** `member_display_name` of the branch entry; null leaves it out. */
    memberName: String? = null,
    /** `staff_first_name` of the branch entry; null leaves it out. */
    staffFirst: String? = null,
    /** `member_first_name` of the branch entry; null leaves it out. */
    memberFirst: String? = null,
    /** The `details` object as JSON (see [detailsJson]); null leaves it `null`. */
    details: String? = null,
    /** `staff_access_off` of the branch entry (D499); null leaves it out. */
    staffAccessOff: Boolean? = null,
    /** `signed_out` of the branch entry (S03); null leaves it out. */
    signedOut: Boolean? = null,
): String {
    val accessOffJson = (if (staffAccessOff == null) "" else ""","staff_access_off":$staffAccessOff""") +
        (if (signedOut == null) "" else ""","signed_out":$signedOut""")
    val staffIdJson = (if (staffId == null) "" else ""","staff_id":"$staffId"""") +
        (if (staffName == null) "" else ""","staff_display_name":"$staffName"""") +
        (if (memberName == null) "" else ""","member_display_name":"$memberName"""") +
        (if (staffFirst == null) "" else ""","staff_first_name":"$staffFirst"""") +
        (if (memberFirst == null) "" else ""","member_first_name":"$memberFirst"""")
    val formJson = if (form == null) "" else ""","form_of_address":"$form""""
    val admissionJson = if (admission == null) "" else ""","admission":"$admission""""
    val memberJson = if (memberId == null) "" else ""","member_id":"$memberId""""
    val activeJson = if (memberActive == null) "" else ""","member_active":$memberActive"""
    val staffJson = staff.joinToString(",") { "\"$it\"" }
    val family = setOf("manager", "vice_manager", "fitness_manager", "area_manager", "chain_admin")
    val grantsJson = if (!appointmentGrants) "" else staff.joinToString(",", prefix = ""","role_permissions":[""", postfix = "]") { r ->
        val perms = buildList {
            if (r in family) add("appointments.manage_workouts")
            if (r in family || r == "receptionist") add("appointments.manage_consultant_meetings")
            if (tourGrants) {
                if (r in family) addAll(listOf("tours.read", "tours.manage"))
                if (r == "receptionist") addAll(listOf("tours.read", "tours.manage_own"))
            }
        }
        """{"role":"$r","permissions":[${perms.joinToString(",") { "\"$it\"" }}]}"""
    }
    return """{"account_id":"a1","account_version":$version,"language":"$language"$formJson,""" +
        """"profile_completion_required":$profileRequired,"verified_phone_e164":"+972501234567",""" +
        """"branches":[{"branch_id":"$branch"$admissionJson$memberJson$activeJson$staffIdJson$accessOffJson,"staff_roles":[$staffJson]$grantsJson}],""" +
        """"capabilities":[],"passkey_enrollment_available":false,"pin_set":false,"details":${details ?: "null"}}"""
}

/**
 * One entry of `me.branches`. [staff] are the staff roles; a null [admission] leaves it out. [signedOut], [accessOff] and
 * [memberId] are left out when null. The names are `Branch <id>` in English and `סניף <id>` in Hebrew.
 */
fun branchJson(
    id: String,
    admission: String? = "admitted",
    staff: List<String> = emptyList(),
    signedOut: Boolean? = null,
    accessOff: Boolean? = null,
    memberId: String? = null,
): String {
    val parts = mutableListOf("\"branch_id\":\"$id\"", "\"branch_name_he\":\"סניף $id\"", "\"branch_name_en\":\"Branch $id\"")
    if (admission != null) parts += "\"admission\":\"$admission\""
    if (memberId != null) parts += "\"member_id\":\"$memberId\""
    if (signedOut != null) parts += "\"signed_out\":$signedOut"
    if (accessOff != null) parts += "\"staff_access_off\":$accessOff"
    parts += "\"staff_roles\":[${staff.joinToString(",") { "\"$it\"" }}]"
    return "{" + parts.joinToString(",") + "}"
}

/** `me` with several branch entries (see [branchJson]). */
fun meJsonBranches(vararg branches: String, profileRequired: Boolean = false): String =
    "{\"account_id\":\"a1\",\"account_version\":3,\"language\":\"he\",\"profile_completion_required\":$profileRequired," +
        "\"verified_phone_e164\":\"+972501234567\",\"branches\":[${branches.joinToString(",")}]," +
        "\"capabilities\":[],\"passkey_enrollment_available\":false,\"pin_set\":false,\"details\":null}"

/** `me.details` as the server sends it. [kind] is `member` or `staff`; every field but the two names may be null. */
fun detailsJson(
    kind: String = "member",
    he: String? = "דנה כהן",
    en: String? = null,
    gender: String? = "female",
    birth: String? = "1990-04-12",
    email: String? = null,
    /** The `home_address` object as JSON (see [addressJson]), or null for none. */
    address: String? = null,
): String {
    fun s(v: String?) = v?.let { "\"$it\"" } ?: "null"
    return """{"kind":"$kind","name_he":${s(he)},"name_en":${s(en)},"gender":${s(gender)},"birth_date":${s(birth)},""" +
        """"email":${s(email)},"home_address":${address ?: "null"},"missing":[],"locked":["name_he","gender","birth_date"]}"""
}

/**
 * A stored `home_address` as the server sends it. The default is Jerusalem, Herzl 12a; pass `city = null` for a legacy address
 * (a street and no city, from before the city existed).
 */
fun addressJson(
    city: Int? = 3000,
    cityHe: String? = "ירושלים",
    cityEn: String? = "Jerusalem",
    street: String? = "הרצל",
    house: String? = "12א",
): String {
    fun s(v: String?) = v?.let { "\"$it\"" } ?: "null"
    return """{"country":${if (city == null) "null" else "\"IL\""},"city_code":${city ?: "null"},"city_he":${s(if (city == null) null else cityHe)},""" +
        """"city_en":${s(if (city == null) null else cityEn)},"street":${s(street)},"house_number":${s(house)}}"""
}

/** The localities list as `GET /localities` answers it: Jerusalem, Tel Aviv - Yafo, a place with no English name. */
const val LOCALITIES_JSON =
    """{"localities":[{"code":3000,"name_he":"ירושלים","name_en":"Jerusalem"},{"code":5000,"name_he":"תל אביב - יפו","name_en":"Tel Aviv - Yafo"},""" +
        """{"code":1234,"name_he":"גנות","name_en":null}]}"""

/** Android's back while a pop-up window is open: it goes to that window (a Dialog), not to the activity under it. */
fun ComposeContentTestRule.dialogBack() {
    waitForIdle()
    runOnUiThread { org.robolectric.shadows.ShadowDialog.getLatestDialog().onBackPressed() }
    waitForIdle()
}

/** Android's own back (button or gesture) as the activity's dispatcher hands it to the screen under test. */
@Suppress("UNCHECKED_CAST")
fun ComposeContentTestRule.systemBack() {
    waitForIdle()
    (this as AndroidComposeTestRule<ActivityScenarioRule<ComponentActivity>, ComponentActivity>)
        .activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
    waitForIdle()
}
