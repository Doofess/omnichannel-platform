package dev.omni.pilot.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState
import dev.omni.pilot.shell.LocalOpenMenu
import dev.omni.pilot.shell.MenuButton
import dev.omni.pilot.ui.glass.GlassTopBar
import dev.omni.pilot.ui.glass.LocalHazeState
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * The height of the floating bottom bar when tab content runs under it (0 elsewhere). A screen pads its scrolling content
 * by it, so the last item can scroll clear of the bar while the list shows blurred behind the bar.
 */
val LocalBottomInset: ProvidableCompositionLocal<Dp> = compositionLocalOf { 0.dp }

/** The bottom padding of scrolling content: [base], and clear of the bar (or the keyboard when it is taller). */
@Composable
fun contentBottomPadding(base: Dp = 24.dp): Dp {
    val bar = LocalBottomInset.current
    if (bar <= 0.dp) return base
    return base + maxOf(bar, WindowInsets.ime.asPaddingValues().calculateBottomPadding())
}

/**
 * A full-screen page: themed background, safe-area padding, a 16 dp gutter and a scrolling column. A title is a floating
 * glass bar over the scrolling content, which is the bar's blur backdrop (D211). A page whose last item is an action
 * passes [clearNote]: while a [Feedback] note shows, the content is padded by the note's height, so the note (drawn over
 * the bottom of the page) never covers the action. [scrollEnabled] false holds the page still, for a child (a map) that
 * takes the vertical drag itself. [bottom] is a group that sits at the bottom of a screen taller than its content and
 * scrolls after the content on a short one (it is never pinned). [pinned] is what stays put: a bar (page colour, a thin
 * line on top) at the bottom of the page, for an edit page's Save. It rides above the tab bar, the keyboard and a [Feedback]
 * note, and the page scrolls in the space above it, never under it, so an item scrolled or focused into view is never behind
 * the bar. It may be combined with [bottom]. [subtitle] is muted text under the title; with it, the title and the subtitle
 * wrap without a line limit and are never cut (only the Branch screen passes one: its name and address appear nowhere
 * else); the bar takes at most 40% of the screen's height, and text taller than that scrolls inside the bar (and only then),
 * so the page always shows. [actions] sit at the end of the bar; the content starts below the bar's measured height, whatever it is.
 */
@Composable
fun Screen(
    title: String?,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    clearNote: Boolean = false,
    scrollEnabled: Boolean = true,
    bottom: (@Composable ColumnScope.() -> Unit)? = null,
    pinned: (@Composable ColumnScope.() -> Unit)? = null,
    subtitle: String? = null,
    actions: @Composable RowScope.() -> Unit = {},
    content: @Composable ColumnScope.() -> Unit,
) {
    ScreenFrame(title, modifier, icon, clearNote, pinned, subtitle, actions) { haze, padding ->
        if (bottom != null) {
            // Modifier.weight does not work inside a scrolling column, so the content gets the viewport height as its minimum.
            BoxWithConstraints(Modifier.fillMaxSize().hazeSource(haze)) {
                val viewport = (maxHeight - padding.calculateTopPadding() - padding.calculateBottomPadding()).coerceAtLeast(0.dp)
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState(), enabled = scrollEnabled).padding(padding)) {
                    Column(Modifier.fillMaxWidth().heightIn(min = viewport), verticalArrangement = Arrangement.SpaceBetween) {
                        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) { content() }
                        Column(Modifier.padding(top = 24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) { bottom() }
                    }
                }
            }
        } else {
            Column(
                Modifier.fillMaxSize().hazeSource(haze).verticalScroll(rememberScrollState(), enabled = scrollEnabled).padding(padding),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                content()
            }
        }
    }
}

/**
 * [Screen] for a long list: the same frame, gutter and glass bar, but the content is a lazy column, so only the rows near
 * the window are composed, measured and drawn (a page of many cards otherwise does all of it in its first frame). [spacing]
 * is the gap between items; [listTag] tags the list itself.
 */
@Composable
fun LazyScreen(
    title: String?,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    clearNote: Boolean = false,
    spacing: Dp = 16.dp,
    listTag: String? = null,
    content: LazyListScope.() -> Unit,
) {
    ScreenFrame(title, modifier, icon, clearNote) { haze, padding ->
        LazyColumn(
            Modifier.fillMaxSize().hazeSource(haze).then(if (listTag != null) Modifier.testTag(listTag) else Modifier),
            contentPadding = padding,
            verticalArrangement = Arrangement.spacedBy(spacing),
            content = content,
        )
    }
}

private enum class FrameSlot { Bar, Body }

/** The most of the frame's height a bar with a subtitle may take; its text scrolls past that. */
private const val SubtitleBarMaxShare = 0.4f

/**
 * What [Screen] and [LazyScreen] share: background, insets, the content's [PaddingValues] and the glass bar over it. The bar
 * is measured first, as Material's Scaffold does, and the body is composed with the bar's height (status bar included) plus
 * 8 dp as its top padding, so a bar that grows (a subtitle, a second title line) never covers the first item.
 */
@Composable
private fun ScreenFrame(
    title: String?,
    modifier: Modifier,
    icon: ImageVector?,
    clearNote: Boolean,
    pinned: (@Composable ColumnScope.() -> Unit)? = null,
    subtitle: String? = null,
    actions: @Composable RowScope.() -> Unit = {},
    body: @Composable (HazeState, PaddingValues) -> Unit,
) {
    val c = LocalOmniColors.current
    val haze = rememberHazeState()
    // Under a bottom bar the bottom inset is content padding (below), not outer padding.
    val underBar = LocalBottomInset.current > 0.dp
    var sides = WindowInsetsSides.Horizontal
    if (title == null) sides += WindowInsetsSides.Top
    if (!underBar) sides += WindowInsetsSides.Bottom
    val insets = WindowInsets.safeDrawing.only(sides)
    val noteHeight = if (clearNote || pinned != null) with(LocalDensity.current) { Feedback.heightPx.collectAsState().value.toDp() } else 0.dp
    // A tab's root screen gets the side menu's button at the start of its title bar (S35); other pages have none.
    val openMenu = LocalOpenMenu.current
    val bottomPadding = contentBottomPadding(24.dp + noteHeight)
    val pinnedLift = contentBottomPadding(0.dp) + noteHeight
    // Whether the bar's text scrolls: only while a bar with a subtitle is taller than its cap (see the measure block).
    var barScrolls by remember { mutableStateOf(false) }
    val scrollText = barScrolls
    // Built here, not inside the measure block below: a lambda created per measure pass is a new instance each time, so the bar
    // slot would recompose on every pass and GlassTopBar could never skip.
    val barContent: (@Composable () -> Unit)? = if (title == null) null else {
        {
            CompositionLocalProvider(LocalHazeState provides haze) {
                GlassTopBar(
                    title, Modifier.testTag("screen-top-bar"), icon, subtitle, scrollText,
                    navigationIcon = if (openMenu != null) ({ MenuButton(openMenu) }) else null,
                    actions = actions,
                )
            }
        }
    }
    Box(modifier.fillMaxSize().background(c.bg).windowInsetsPadding(insets)) {
        SubcomposeLayout(Modifier.fillMaxSize()) { constraints ->
            val loose = constraints.copy(minWidth = 0, minHeight = 0)
            // A bar with a subtitle (the branch's name and address) takes at most 40% of the frame, status bar included, so it is
            // always measured at that cap (a Measurable can be measured only once per pass, so it cannot be tried loose first). Its
            // text scrolls only when it overflows, because a scroll modifier takes every drag that starts on the text, even a
            // disabled one: [barScrolls] switches it on when the bar fills the cap (the text may be taller) and off when the bar
            // comes out shorter than the cap (the text fits). Stable: a bar shorter than the cap stays off, one that fills it stays
            // on, whatever the state it was measured in, so the switch settles after one extra pass and never flips back and forth.
            // Every other bar is measured loose, as before.
            val cap = if (subtitle == null || constraints.maxHeight == Constraints.Infinity) null
            else (constraints.maxHeight * SubtitleBarMaxShare).roundToInt()
            val barConstraints = if (cap == null) loose else loose.copy(maxHeight = cap)
            val bar = if (barContent == null) null else subcompose(FrameSlot.Bar, barContent).map { it.measure(barConstraints) }
            if (bar != null && cap != null) {
                val fills = bar.maxOf { it.height } >= cap
                if (fills != scrollText) barScrolls = fills
            }
            val top = if (bar == null) 24.dp else bar.maxOf { it.height }.toDp() + 8.dp
            val content = subcompose(FrameSlot.Body) {
                if (pinned == null) {
                    body(haze, PaddingValues(start = 16.dp, end = 16.dp, top = top, bottom = bottomPadding))
                } else {
                    // The page scrolls above the bar, not under it: what is scrolled or focused into view is never behind Save (S29).
                    Column(Modifier.fillMaxSize()) {
                        Box(Modifier.weight(1f).fillMaxWidth()) { body(haze, PaddingValues(start = 16.dp, end = 16.dp, top = top, bottom = 16.dp)) }
                        // The bar's colour runs down under the tab bar (or the keyboard, or a note): its bottom padding is that lift.
                        Column(Modifier.fillMaxWidth().testTag("screen-pinned").background(c.bg).padding(bottom = pinnedLift)) {
                            Box(Modifier.fillMaxWidth().height(1.dp).background(c.border))
                            Column(
                                Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 12.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) { pinned() }
                        }
                    }
                }
            }.map { it.measure(constraints) }
            layout(constraints.maxWidth, constraints.maxHeight) {
                content.forEach { it.place(0, 0) }
                bar?.forEach { it.place(0, 0) }
            }
        }
    }
}

/** Secondary copy under a title. */
@Composable
fun MutedText(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier = modifier, color = LocalOmniColors.current.muted, style = MaterialTheme.typography.bodyMedium)
}
