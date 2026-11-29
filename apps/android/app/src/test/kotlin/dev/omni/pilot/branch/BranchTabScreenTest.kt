package dev.omni.pilot.branch

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
import androidx.compose.ui.text.TextLayoutResult
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.staff.StaffFixtures
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.shell.LocalOpenMenu
import dev.omni.pilot.testing.dialogBack
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.theme.Brand
import dev.omni.pilot.ui.theme.LocalBrand
import java.time.LocalDate
import okhttp3.OkHttpClient
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BranchTabScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    // Every picture answers 404: the tiles show their fallback and no request leaves the test.
    private val images = RemoteImages(
        OkHttpClient.Builder().addInterceptor { c ->
            okhttp3.Response.Builder().request(c.request()).protocol(okhttp3.Protocol.HTTP_1_1).code(404).message("m")
                .body(ByteArray(0).toResponseBody(null)).build()
        }.build(),
    )
    private val links = object : ExternalLinks {
        override fun open(url: String) = true
        override fun dial(telUrl: String) = true
    }
    private val opened = mutableListOf<String>()
    private val today = LocalDate.of(2026, 11, 2)

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun show(
        gallery: Boolean = false,
        edit: BranchEditActions? = null,
        lang: Lang = Lang.he,
        background: Boolean = false,
        menu: Boolean = false,
        brand: Brand? = null,
        json: (String) -> String = { it },
    ) {
        val body = BranchFixtures.json().let {
            if (gallery) it.replace("\"gallery\":[]", "\"gallery\":[${BranchFixtures.media("g0")},${BranchFixtures.media("g1")}]") else it
        }.let {
            if (background) it.replace("\"background\":null", "\"background\":${BranchFixtures.media("bg")}") else it
        }.let(json)
        fake.on("GET", BranchFixtures.PATH, Answer.ok(body))
        showWith(edit, lang, menu, brand)
    }

    /** The tab over whatever the fake already answers for the branch; [brand] null keeps the theme's own (Gold's in tests). */
    private fun showWith(edit: BranchEditActions? = null, lang: Lang = Lang.he, menu: Boolean = false, brand: Brand? = null) {
        fake.on("GET", BranchFixtures.TEAM, BranchFixtures.teamAnswer(BranchFixtures.teamRow("s1", "Noa"), BranchFixtures.teamRow("s2", "Avi")))
        val branch = BranchModel(fake.api, "b1", { 0L }, kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined))
        val team = TeamModel(fake.api, StaffFixtures.acting(fake, ActingRole.member), { 0L })
        rule.setOmni(lang) {
            CompositionLocalProvider(LocalOpenMenu provides if (menu) ({}) else null, LocalBrand provides (brand ?: LocalBrand.current)) {
                BranchTabScreen(
                    branch = branch, team = team, lang = lang, today = today, images = images, links = links,
                    onOpenCard = { opened += it },
                    edit = edit,
                )
            }
        }
    }

    @Test fun `the tab shows the branch page with the team list in it, and a row calls onOpenCard with its id`() {
        show()
        rule.waitUntil(5_000) { exists("branch-hours") && exists("team-row-s1") && exists("team-row-s2") }
        assertTrue(exists("branch-tab"))
        rule.onNodeWithTag("team-row-s2").performScrollTo().performClick()
        assertEquals(listOf("s2"), opened)
    }

    @Test fun `it reads the branch and the team once when it opens`() {
        show()
        rule.waitUntil(5_000) { exists("team-row-s1") }
        assertEquals(1, fake.requestsTo("GET", BranchFixtures.PATH).size)
        assertEquals(1, fake.requestsTo("GET", BranchFixtures.TEAM).size)
        assertFalse(exists("gallery-popup"))
    }

    @Test fun `a gallery tap pops the picture out over the tab at that picture and a tap on the scrim returns to the tab`() {
        show(gallery = true)
        rule.waitUntil(5_000) { exists("gallery-1") }
        rule.onNodeWithTag("gallery-1").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("gallery-popup-page-1") }
        assertTrue(exists("branch-tab"))
        assertFalse(exists("viewer-close"))
        rule.onNodeWithTag("gallery-popup-scrim").performTouchInput { click(Offset(8f, 8f)) }
        rule.waitUntil(5_000) { !exists("gallery-popup") }
        assertTrue(exists("branch-hours"))
    }

    @Test fun `an open gallery popup hides the tab behind it from accessibility services`() {
        show(gallery = true)
        rule.waitUntil(5_000) { exists("gallery-1") && exists("team-row-s1") }
        rule.onNodeWithTag("gallery-1").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("gallery-popup") }
        rule.onNodeWithTag("team-row-s1").assertDoesNotExist()
        rule.dialogBack()
        rule.waitUntil(5_000) { !exists("gallery-popup") }
        assertTrue(exists("team-row-s1"))
    }

    // The edit buttons (plan 37b ruling 18) ---------------------------------------------------------------------------

    private fun acting(role: ActingRole) =
        dev.omni.pilot.appointments.ActingContext(
            fake.api, "b1", role,
            dev.omni.pilot.requests.RequestFixtures.me(role, "s9", *dev.omni.pilot.staff.rolePermissions(role).toTypedArray()),
        )

    private fun bounds(tag: String): Rect = rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
    private fun dp(value: Int) = value * rule.density.density
    private fun layoutOf(tag: String): TextLayoutResult {
        val out = mutableListOf<TextLayoutResult>()
        rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().config
            .getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(out)
        return out.single()
    }

    @Test fun `the bar shows the branch name with the address under it, and the page does not repeat them`() {
        show()
        rule.waitUntil(5_000) { exists("branch-hours") }
        rule.onNodeWithTag("top-bar-title", useUnmergedTree = true).assertTextEquals("סניף")
        rule.onNodeWithTag("top-bar-subtitle", useUnmergedTree = true).assertTextEquals("כתובת")
        rule.onAllNodesWithText("סניף").assertCountEquals(1)
        rule.onAllNodesWithText("כתובת").assertCountEquals(1)
    }

    @Test fun `in English the bar shows the English name and address`() {
        show(lang = Lang.en)
        rule.waitUntil(5_000) { exists("branch-hours") }
        rule.onNodeWithTag("top-bar-title", useUnmergedTree = true).assertTextEquals("Test Branch")
        rule.onNodeWithTag("top-bar-subtitle", useUnmergedTree = true).assertTextEquals("Addr")
    }

    @Test fun `while the branch loads the bar says the branch title, with no subtitle and no pencil`() {
        val hold = fake.hold("GET", BranchFixtures.PATH)
        try {
            showWith(edit = BranchEditActions(info = {}))
            rule.waitUntil(5_000) { hold.isReached }
            rule.onNodeWithTag("top-bar-title", useUnmergedTree = true).assertTextEquals(hebrew("branch.title"))
            assertFalse(exists("top-bar-subtitle"))
            assertFalse(exists("branch-edit-open-info"))
            assertTrue(exists("chain-logo"))
        } finally {
            hold.release()
        }
    }

    @Test fun `after a failure Retry sits below the bar and there is no pencil`() {
        fake.on("GET", BranchFixtures.PATH, Answer.problem(500, "INTERNAL_ERROR"))
        showWith(edit = BranchEditActions(info = {}))
        rule.waitUntil(5_000) { exists("branch-retry") }
        assertTrue(bounds("branch-retry").top >= bounds("screen-top-bar").bottom)
        assertFalse(exists("branch-edit-open-info"))
        rule.onNodeWithTag("top-bar-title", useUnmergedTree = true).assertTextEquals(hebrew("branch.title"))
    }

    @Test fun `the editor's pencil is in the bar's corner and the logo just inside it`() {
        show(edit = BranchEditActions(info = {}))
        rule.waitUntil(5_000) { exists("branch-edit-open-info") }
        val pencil = bounds("branch-edit-open-info")
        val bar = bounds("screen-top-bar")
        assertEquals(dp(48), pencil.width, 1f)
        assertEquals(dp(48), pencil.height, 1f)
        assertTrue("the pencil is inside the bar", pencil.left >= bar.left && pencil.right <= bar.right && pencil.top >= bar.top && pencil.bottom <= bar.bottom)
        assertTrue("Hebrew: the pencil is left of the logo", pencil.right <= bounds("chain-logo").left)
        assertTrue("the pencil is the corner", pencil.left - bar.left <= dp(16))
        val label = rule.onNodeWithTag("branch-edit-open-info").fetchSemanticsNode().config.getOrNull(SemanticsProperties.ContentDescription)
        assertEquals(listOf(hebrew("branch.edit")), label)
    }

    @Test fun `in English the pencil is at the right and the logo just inside it`() {
        show(edit = BranchEditActions(info = {}), lang = Lang.en)
        rule.waitUntil(5_000) { exists("branch-edit-open-info") }
        val pencil = bounds("branch-edit-open-info")
        assertTrue(pencil.left >= bounds("chain-logo").right)
        assertTrue(bounds("screen-top-bar").right - pencil.right <= dp(16))
    }

    // Review round 10: the 8 dp between the badge and the pencil belongs to the two of them; without a badge the pencil sits
    // against the text column, whose own 8 dp end padding is the only gap (it used to be 16).
    @Test fun `under GymBro the pencil has no badge and sits one 8 dp gap from the title's end, not two`() {
        show(edit = BranchEditActions(info = {}), lang = Lang.en, brand = Brand.gymbro)
        rule.waitUntil(5_000) { exists("branch-edit-open-info") }
        rule.waitForIdle()
        assertFalse(exists("chain-logo"))
        val column = bounds("top-bar-text")
        // The column's bounds include its own 8 dp end padding, so its content ends 8 dp inside them.
        val gap = bounds("branch-edit-open-info").left - (column.right - dp(8))
        assertEquals("the gap from the text column's content end to the pencil is ${gap / rule.density.density} dp", dp(8), gap, dp(1))
    }

    @Test fun `under Gold's the badge and the pencil are 8 dp apart`() {
        show(edit = BranchEditActions(info = {}), lang = Lang.en)
        rule.waitUntil(5_000) { exists("branch-edit-open-info") }
        rule.waitForIdle()
        assertEquals(dp(8), bounds("branch-edit-open-info").left - bounds("chain-logo").right, dp(1))
    }

    @Test fun `a tap on the pencil opens the edit page`() {
        val calls = mutableListOf<String>()
        show(edit = BranchEditActions(info = { calls += "info" }))
        rule.waitUntil(5_000) { exists("branch-hours") }
        assertFalse(exists("branch-edit-open-gallery"))
        assertFalse(exists("branch-edit-open-location"))
        rule.onNodeWithTag("branch-edit-open-info").performClick()
        assertEquals(listOf("info"), calls)
    }

    @Test fun `without edit rights the logo is in the corner and there is no pencil`() {
        show(edit = null)
        rule.waitUntil(5_000) { exists("branch-hours") }
        for (tag in listOf("branch-edit-open-info", "branch-edit-open-gallery", "branch-edit-open-location")) assertFalse(tag, exists(tag))
        assertTrue("the logo is the corner", bounds("chain-logo").left - bounds("screen-top-bar").left <= dp(16))
    }

    @Test fun `a drag that starts on the short branch name scrolls the page, as one on the page does`() {
        show(background = true, gallery = true)
        rule.waitUntil(5_000) { exists("branch-hours") }
        fun dragFrom(tag: String, dy: Float): Float {
            val before = bounds("branch-page").top
            rule.onNodeWithTag(tag, useUnmergedTree = true).performTouchInput { swipe(center, center + Offset(0f, dy), 300) }
            rule.waitForIdle()
            return before - bounds("branch-page").top
        }
        // The page first, as the control (it must be taller than the screen), then back to the top, then the bar.
        val fromPage = dragFrom("branch-hours", -dp(120))
        dragFrom("branch-hours", dp(600))
        val top = bounds("branch-page").top
        val fromBar = dragFrom("top-bar-title", -dp(120))
        assertTrue("a drag on the page scrolls it by $fromPage px, on the bar's name by $fromBar px (from $top)", fromPage > dp(40) && fromBar > dp(40))
    }

    @Test fun `the page's first item starts below the loaded two-line bar`() {
        show(background = true)
        rule.waitUntil(5_000) { exists("branch-hours") }
        val bar = bounds("screen-top-bar")
        assertTrue(exists("top-bar-subtitle"))
        assertTrue("the bar is ${bar.height} px", bar.height > dp(56))
        // The page's column starts where its first item (the background picture) starts.
        assertEquals(bar.bottom + dp(8), bounds("branch-page").top, 1f)
    }

    @Test
    @Config(qualifiers = "w360dp-h740dp")
    fun `on a 360 dp phone the pilot name wraps and nothing overlaps`() {
        show(edit = BranchEditActions(info = {}), menu = true, json = { it.replace("\"name_he\":\"סניף\"", "\"name_he\":\"גולדס ג'ים לנדמרק\"") })
        rule.waitUntil(5_000) { exists("branch-edit-open-info") }
        val layout = layoutOf("top-bar-title")
        assertTrue("the name is cut: ${layout.layoutInput.text.text}", !layout.hasVisualOverflow && (0 until layout.lineCount).none { layout.isLineEllipsized(it) })
        assertEquals(dp(40), bounds("chain-logo").width, 1f)
        assertEquals(dp(40), bounds("chain-logo").height, 1f)
        assertEquals(dp(48), bounds("branch-edit-open-info").width, 1f)
        val tags = listOf("shell-menu-button", "title-icon", "top-bar-title", "chain-logo", "branch-edit-open-info")
        for (i in tags.indices) for (j in i + 1 until tags.size) {
            assertFalse("${tags[i]} overlaps ${tags[j]}", bounds(tags[i]).overlaps(bounds(tags[j])))
        }
    }

    @Test
    @Config(qualifiers = "w360dp-h740dp")
    fun `on a 360 dp phone the pilot's English address wraps and is never cut, since the page shows it nowhere else`() {
        show(
            edit = BranchEditActions(info = {}), menu = true, lang = Lang.en,
            json = { it.replace("\"address_en\":\"Addr\"", "\"address_en\":\"HaArba'a St 13, Tel Aviv-Yafo, Israel\"") },
        )
        rule.waitUntil(5_000) { exists("branch-edit-open-info") }
        val layout = layoutOf("top-bar-subtitle")
        assertTrue("the address is cut: ${layout.layoutInput.text.text}", !layout.hasVisualOverflow && (0 until layout.lineCount).none { layout.isLineEllipsized(it) })
        assertEquals(2, layout.lineCount)
    }

    @Test
    @Config(qualifiers = "w360dp-h740dp", fontScale = 1.3f)
    fun `at the Large font the English address wraps to three or more lines, is never cut, and the page starts below the taller bar`() {
        show(
            edit = BranchEditActions(info = {}), menu = true, lang = Lang.en,
            json = { it.replace("\"address_en\":\"Addr\"", "\"address_en\":\"HaArba'a St 13, Tel Aviv-Yafo, Israel\"") },
        )
        rule.waitUntil(5_000) { exists("branch-edit-open-info") }
        val layout = layoutOf("top-bar-subtitle")
        assertEquals("the address runs at font scale 1.3", 1.3f, layout.layoutInput.density.fontScale, 0.001f)
        assertTrue("the address is cut: ${layout.layoutInput.text.text}", !layout.hasVisualOverflow && (0 until layout.lineCount).none { layout.isLineEllipsized(it) })
        assertTrue("the address takes ${layout.lineCount} lines", layout.lineCount >= 3)
        assertEquals(bounds("screen-top-bar").bottom + dp(8), bounds("branch-page").top, 1f)
    }

    @Test
    @Config(qualifiers = "w360dp-h740dp", fontScale = 1.3f)
    fun `at the Large font a long Hebrew branch name wraps to three or more lines, is never cut, and nothing overlaps`() {
        show(edit = BranchEditActions(info = {}), menu = true, json = { it.replace("\"name_he\":\"סניף\"", "\"name_he\":\"גולדס ג'ים לנדמרק תל אביב, ליד שרונה מרקט\"") })
        rule.waitUntil(5_000) { exists("branch-edit-open-info") }
        val layout = layoutOf("top-bar-title")
        assertEquals("the name runs at font scale 1.3", 1.3f, layout.layoutInput.density.fontScale, 0.001f)
        assertTrue("the name is cut: ${layout.layoutInput.text.text}", !layout.hasVisualOverflow && (0 until layout.lineCount).none { layout.isLineEllipsized(it) })
        assertTrue("the name takes ${layout.lineCount} lines", layout.lineCount >= 3)
        val tags = listOf("shell-menu-button", "title-icon", "top-bar-title", "chain-logo", "branch-edit-open-info")
        for (i in tags.indices) for (j in i + 1 until tags.size) {
            assertFalse("${tags[i]} overlaps ${tags[j]}", bounds(tags[i]).overlaps(bounds(tags[j])))
        }
    }

    // Review round 9 (user, 2026-11-29: "icons to the top"): in a bar with a subtitle the menu button, the pin, the badge and the
    // pencil line up with the name's first line, in the top corner, not in the middle of a tall bar.
    private val barIcons = listOf("shell-menu-button", "title-icon", "chain-logo", "branch-edit-open-info")

    private fun assertIconsOnFirstLine() {
        val layout = layoutOf("top-bar-title")
        val firstLineCentre = bounds("top-bar-title").top + (layout.getLineTop(0) + layout.getLineBottom(0)) / 2
        for (tag in barIcons) {
            val b = bounds(tag)
            assertEquals("$tag's centre is on the name's first line", firstLineCentre, (b.top + b.bottom) / 2, dp(2))
        }
    }

    @Test
    @Config(qualifiers = "w360dp-h740dp", fontScale = 1.3f)
    fun `in a tall bar the menu button, the pin, the badge and the pencil line up with the name's first line, in the top corner`() {
        show(edit = BranchEditActions(info = {}), menu = true, json = { it.replace("\"name_he\":\"סניף\"", "\"name_he\":\"גולדס ג'ים לנדמרק תל אביב, ליד שרונה מרקט\"") })
        rule.waitUntil(5_000) { exists("branch-edit-open-info") }
        rule.waitForIdle()
        val layout = layoutOf("top-bar-title")
        assertEquals("the name runs at font scale 1.3", 1.3f, layout.layoutInput.density.fontScale, 0.001f)
        assertTrue("the name takes ${layout.lineCount} lines", layout.lineCount >= 3)
        assertIconsOnFirstLine()
        val bar = bounds("screen-top-bar")
        assertTrue("the pencil is in the bar's top third", bounds("branch-edit-open-info").top < bar.top + bar.height / 3)
    }

    @Test
    @Config(qualifiers = "w360dp-h740dp")
    fun `in the pilot's normal two-line bar the icons line up with the name's first line too`() {
        show(edit = BranchEditActions(info = {}), menu = true, lang = Lang.en)
        rule.waitUntil(5_000) { exists("branch-edit-open-info") }
        rule.waitForIdle()
        assertEquals("the name runs at font scale 1", 1.0f, layoutOf("top-bar-title").layoutInput.density.fontScale, 0.001f)
        assertIconsOnFirstLine()
    }

    @Test
    @Config(qualifiers = "w740dp-h360dp", fontScale = 2.0f)
    fun `in landscape at twice the font size the pilot's name and address stay whole and the bar keeps under 40 percent of the screen`() {
        show(
            edit = BranchEditActions(info = {}), menu = true,
            json = {
                it.replace("\"name_he\":\"סניף\"", "\"name_he\":\"גולדס ג'ים לנדמרק\"")
                    .replace("\"address_he\":\"כתובת\"", "\"address_he\":\"רחוב הארבעה 13, תל אביב-יפו\"")
            },
        )
        rule.waitUntil(5_000) { exists("branch-edit-open-info") }
        val name = layoutOf("top-bar-title")
        val address = layoutOf("top-bar-subtitle")
        assertEquals("the bar runs at font scale 2", 2.0f, name.layoutInput.density.fontScale, 0.001f)
        // Not hasVisualOverflow: for a text shorter than its line, the layout read through semantics is as wide as the
        // column while the node hugs the text, so didOverflowWidth is set although every glyph is drawn (round-6 pixel check).
        for (layout in listOf(name, address)) {
            assertTrue("cut: ${layout.layoutInput.text.text}", !layout.didOverflowHeight && (0 until layout.lineCount).none { layout.isLineEllipsized(it) })
        }
        val bar = bounds("screen-top-bar")
        assertTrue("the bar is ${bar.height / rule.density.density} dp of 360 (name ${name.lineCount} lines, address ${address.lineCount})", bar.height <= dp(144))
        assertEquals(bar.bottom + dp(8), bounds("branch-page").top, 1f)
    }

    // The API accepts an address of up to 300 characters (packages/api-contract/src/profiles.ts); the bar takes at most 40 percent
    // of the screen and the rest of the text scrolls inside it, so the page under it is always visible.
    private val longAddress = generateSequence { "HaArba'a St 13, Tel Aviv-Yafo, Israel" }.take(10).joinToString(", ").take(300)

    private fun rootHeight() = rule.onRoot().fetchSemanticsNode().boundsInRoot.height

    private fun scrollRange(tag: String) =
        rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().config.getOrNull(SemanticsProperties.VerticalScrollAxisRange)

    private fun showLongAddress(lang: Lang = Lang.en) = show(
        edit = BranchEditActions(info = {}), menu = true, lang = lang,
        json = { it.replace("\"address_en\":\"Addr\"", "\"address_en\":\"$longAddress\"") },
    )

    @Test
    @Config(qualifiers = "w360dp-h740dp", fontScale = 1.3f)
    fun `a 300-character address at the Large font keeps the bar under 40 percent, the page below it, and scrolls the rest inside the bar`() {
        assertEquals(300, longAddress.length)
        showLongAddress()
        rule.waitUntil(5_000) { exists("branch-edit-open-info") }
        rule.waitForIdle()
        val bar = bounds("screen-top-bar")
        assertTrue("the bar is ${bar.height} px of ${rootHeight()}", bar.height <= rootHeight() * 0.4f + 1f)
        assertEquals(bar.bottom + dp(8), bounds("branch-page").top, 1f)
        assertTrue("the page's top is on the screen", bounds("branch-page").top < rootHeight())
        val layout = layoutOf("top-bar-subtitle")
        assertEquals(longAddress, layout.layoutInput.text.text)
        assertTrue("the address is ellipsized", (0 until layout.lineCount).none { layout.isLineEllipsized(it) })
        // The text is taller than the room the cap leaves, so the column scrolls; scrolling it to the end brings the address's end into the bar.
        val before = scrollRange("top-bar-text")
        assertTrue("the text column can scroll", before != null && before.maxValue() > 0f && before.value() == 0f)
        val titleTop = bounds("top-bar-title").top
        val scrollBy = rule.onNodeWithTag("top-bar-text", useUnmergedTree = true).fetchSemanticsNode().config[SemanticsActions.ScrollBy].action!!
        rule.runOnIdle { scrollBy(0f, 1_000_000f) }
        rule.waitForIdle()
        val after = scrollRange("top-bar-text")!!
        assertEquals("scrolled to the end", after.maxValue(), after.value(), 0.5f)
        assertTrue("the title moved up", bounds("top-bar-title").top < titleTop)
        assertTrue(
            "the address's last line is inside the bar's text area",
            bounds("top-bar-subtitle").bottom <= bounds("top-bar-text").bottom + 1f,
        )
    }

    @Test
    @Config(qualifiers = "w740dp-h360dp", fontScale = 2.0f)
    fun `in landscape at twice the font size a 300-character address keeps the bar under 40 percent and the page on screen`() {
        showLongAddress()
        rule.waitUntil(5_000) { exists("branch-edit-open-info") }
        rule.waitForIdle()
        val bar = bounds("screen-top-bar")
        assertTrue("the bar is ${bar.height} px of ${rootHeight()}", bar.height <= rootHeight() * 0.4f + 1f)
        assertEquals(bar.bottom + dp(8), bounds("branch-page").top, 1f)
        assertTrue("the page's top is on the screen", bounds("branch-page").top < rootHeight())
        assertTrue("the text column can scroll", (scrollRange("top-bar-text")?.maxValue() ?: 0f) > 0f)
    }

    @Test
    @Config(qualifiers = "w360dp-h740dp", fontScale = 1.3f)
    fun `the pilot's short address fits under the cap, so the bar's text has no scroll at all`() {
        show(
            edit = BranchEditActions(info = {}), menu = true, lang = Lang.en,
            json = { it.replace("\"address_en\":\"Addr\"", "\"address_en\":\"HaArba'a St 13, Tel Aviv-Yafo, Israel\"") },
        )
        rule.waitUntil(5_000) { exists("branch-edit-open-info") }
        rule.waitForIdle()
        assertTrue("the bar is under the cap", bounds("screen-top-bar").height < rootHeight() * 0.4f)
        // Absent, not disabled: any scroll modifier on the text takes the drags that start on it, so they would not reach the page.
        val config = rule.onNodeWithTag("top-bar-text", useUnmergedTree = true).fetchSemanticsNode().config
        assertEquals(null, config.getOrNull(SemanticsProperties.VerticalScrollAxisRange))
        assertEquals(null, config.getOrNull(SemanticsActions.ScrollBy))
    }

    @Test fun `the edit buttons follow branch hours_and_info from the permission matrix, not a role name`() {
        for (role in ActingRole.entries) {
            val expected = "branch.hours_and_info" in dev.omni.pilot.staff.rolePermissions(role)
            assertEquals(role.name, expected, branchEditOffered(acting(role)))
        }
        assertTrue(branchEditOffered(acting(ActingRole.manager)))
        assertTrue(branchEditOffered(acting(ActingRole.vice_manager)))
        assertFalse("a fitness manager lacks branch.hours_and_info", branchEditOffered(acting(ActingRole.fitness_manager)))
        assertFalse(branchEditOffered(acting(ActingRole.trainer)))
        assertFalse(branchEditOffered(acting(ActingRole.receptionist)))
        assertFalse(branchEditOffered(acting(ActingRole.member)))
    }
}
