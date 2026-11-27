package dev.omni.pilot.activity

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.ActivityItem
import dev.omni.pilot.api.model.ActivityItemType
import dev.omni.pilot.api.model.Notification
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.calendar.dateText
import dev.omni.pilot.inbox.formatWhen
import dev.omni.pilot.members.ChoiceChip
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.requests.DecideDialog
import dev.omni.pilot.requests.DecideMode
import dev.omni.pilot.requests.RequestCard
import dev.omni.pilot.requests.RequestRow
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.LocalBottomInset
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.contentBottomPadding
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.Instant
import java.time.LocalDate
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** The badge's colours as the tests read them (a node's semantics hold what was drawn). */
internal val ActivityBadgeContainer = SemanticsPropertyKey<Color>("ActivityBadgeContainer")
internal val ActivityBadgeContent = SemanticsPropertyKey<Color>("ActivityBadgeContent")

/**
 * The Activity tab's icon: the bell, with a red count on it (S17): `danger` under `onError`, 1 to 99 then `99+`, nothing at 0.
 * A screen reader hears the count with the icon ("3 unread"). Tags: `tab-icon-activity`, `activity-badge`.
 */
@Composable
fun ActivityTabIcon(count: Int, modifier: Modifier = Modifier) {
    val c = LocalOmniColors.current
    val text = badgeText(count)
    val spoken = text?.let { str(K.SHELL_UNREAD, "n" to it) }
    // One value for the drawn colours and the test's semantics, so a test of the semantics pins what is drawn.
    val fill = c.danger
    val onError = MaterialTheme.colorScheme.onError
    BadgedBox(
        badge = {
            if (text != null) {
                Badge(containerColor = fill, contentColor = onError) {
                    Text(
                        text,
                        modifier = Modifier.testTag("activity-badge").semantics {
                            this[ActivityBadgeContainer] = fill
                            this[ActivityBadgeContent] = onError
                        },
                    )
                }
            }
        },
        modifier = modifier.testTag("tab-icon-activity").semantics { if (spoken != null) contentDescription = spoken },
    ) {
        Icon(AppIcons.Bell, contentDescription = null)
    }
}

/** The request a decision window is open for, and in which mode. */
private data class Acting(val id: String, val mode: DecideMode)

/**
 * Activity (S17, S34): notices and credit requests as one list, newest first, under the day they happened (Asia/Jerusalem,
 * "Today", "Yesterday", then a date), with the chips All, Unread and Requests (the last only for a role that has requests).
 * A notice is today's inbox row and runs [onOpenNotice]; an open request is a [RequestCard] with round approve and reject
 * when the role may decide it, and a decided one is the compact [RequestRow]; both run [onOpenRequest] when opened (after the
 * model marks its notices read). [scope] is the app scope, so a decision is announced even if its window has gone.
 * Tags: `activity`, `activity-list`, `activity-chip-all`, `activity-chip-unread`, `activity-chip-requests`,
 * `activity-day-<yyyy-mm-dd>`, `activity-unread-<id>`, `activity-error`, `activity-empty`, `activity-load-more`,
 * `inbox-item-<id>` (a notice row).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ActivityScreen(
    model: ActivityModel,
    onOpenNotice: (String) -> Unit,
    onOpenRequest: (String) -> Unit,
    scope: CoroutineScope,
    modifier: Modifier = Modifier,
    now: () -> Instant = { model.now() },
) {
    val state by model.state.collectAsState()
    val ctx = LocalStrings.current
    val c = LocalOmniColors.current
    val ui = rememberCoroutineScope()
    var acting by remember { mutableStateOf<Acting?>(null) }
    // The list is current whenever the tab is shown again, on a pull down, and after any decision.
    LaunchedEffect(model) { model.reload() }
    LaunchedEffect(model) { model.watch() }

    // Under a bottom bar the list runs behind it: the bottom inset is content padding, so the last row scrolls clear.
    val underBar = LocalBottomInset.current > 0.dp
    val insets = if (underBar) WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal) else WindowInsets.safeDrawing
    val bottom = contentBottomPadding()
    val today = JerusalemTime.today(now())
    val open: (ActivityItem) -> Unit = { item ->
        // On the app scope: opening the request leaves this screen, which cancels `ui` before the reads and the count finish.
        scope.launch { model.open(item) }
        onOpenRequest(item.id)
    }
    Box(modifier.fillMaxSize().background(c.bg).windowInsetsPadding(insets).testTag("activity")) {
        PullToRefreshBox(
            isRefreshing = state.busy && state.loaded,
            onRefresh = { ui.launch { model.reload() } },
            modifier = Modifier.fillMaxSize(),
        ) {
            LazyColumn(
                Modifier.fillMaxSize().padding(horizontal = 16.dp).testTag("activity-list"),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                contentPadding = PaddingValues(top = 24.dp, bottom = bottom),
            ) {
                item(key = "title") {
                    // The tab's icon beside its title (D437): decoration, the title says it.
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(AppIcons.Bell, contentDescription = null, tint = c.text, modifier = Modifier.size(24.dp).testTag("title-icon"))
                        Text(
                            str(K.ACTIVITY_TITLE),
                            style = MaterialTheme.typography.headlineSmall,
                            color = c.text,
                            modifier = Modifier.semantics { heading() },
                        )
                    }
                }
                item(key = "chips") {
                    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Chip(str(K.ACTIVITY_FILTER_ALL), ActivityFilter.All, state.filter, "activity-chip-all") { ui.launch { model.setFilter(it) } }
                        Chip(str(K.ACTIVITY_FILTER_UNREAD), ActivityFilter.Unread, state.filter, "activity-chip-unread") { ui.launch { model.setFilter(it) } }
                        if (model.sees) {
                            Chip(str(K.REQUESTS_TITLE), ActivityFilter.Requests, state.filter, "activity-chip-requests") { ui.launch { model.setFilter(it) } }
                        }
                    }
                }
                state.error?.let { ref ->
                    item(key = "error") { Banner(resolveError(ref, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("activity-error")) }
                }
                if (state.loaded && state.items.isEmpty()) {
                    item(key = "empty") {
                        val key = when (state.filter) {
                            ActivityFilter.All -> K.ACTIVITY_EMPTY
                            ActivityFilter.Unread -> K.ACTIVITY_EMPTY_UNREAD
                            ActivityFilter.Requests -> K.ACTIVITY_EMPTY_REQUESTS
                        }
                        MutedText(str(key), Modifier.testTag("activity-empty"))
                    }
                }
                var day: LocalDate? = null
                for (row in state.items) {
                    val d = JerusalemTime.localDate(row.at)
                    if (d != day) {
                        day = d
                        item(key = "day-$d") { DayHeading(d, today) }
                    }
                    item(key = row.id) {
                        val notice = row.notice
                        val request = row.request
                        when {
                            row.type == ActivityItemType.notice && notice != null ->
                                NoticeRow(notice) { onOpenNotice(row.id) }
                            request != null -> Box(Modifier.fillMaxWidth()) {
                                if (request.state == dev.omni.pilot.api.model.CreditRequestState.OPEN) {
                                    RequestCard(
                                        request, model.role, model.powers, model.staffId, model.now(),
                                        onAct = { mode -> acting = Acting(request.id, mode) },
                                        onOpen = { open(row) },
                                    )
                                } else {
                                    RequestRow(request, onOpen = { open(row) })
                                }
                                if (row.notice_ids.isNotEmpty()) UnreadDot(row.id, Modifier.align(Alignment.TopStart))
                            }
                        }
                    }
                }
                if (state.hasMore) {
                    item(key = "more") {
                        OmniButton(
                            str(K.INBOX_LOAD_MORE),
                            onClick = { ui.launch { model.loadMore() } },
                            variant = ButtonVariant.Secondary,
                            busy = state.busy,
                            modifier = Modifier.testTag("activity-load-more"),
                        )
                    }
                }
            }
        }
    }
    acting?.let { a ->
        val decide = remember(a) { model.decide(a.mode, a.id, scope) }
        DecideDialog(decide, onDone = { acting = null }, onDismiss = { acting = null })
    }
}

@Composable
private fun Chip(label: String, filter: ActivityFilter, chosen: ActivityFilter, tag: String, onPick: (ActivityFilter) -> Unit) {
    // The selected chip is the accent fill with on-accent text (D143/D144): ChoiceChip draws it so.
    ChoiceChip(label, selected = filter == chosen, tag = tag, onClick = { onPick(filter) })
}

@Composable
private fun DayHeading(day: LocalDate, today: LocalDate) {
    val c = LocalOmniColors.current
    val text = when (day) {
        today -> str(K.ACTIVITY_DAY_TODAY)
        today.minusDays(1) -> str(K.ACTIVITY_DAY_YESTERDAY)
        else -> dateText(day)
    }
    Text(
        text,
        color = c.muted,
        style = MaterialTheme.typography.titleSmall,
        modifier = Modifier.padding(top = 8.dp).testTag("activity-day-$day").semantics { heading() },
    )
}

/** A red dot at a request row's corner: something in it was not read yet. The dot is red like the tab's count, not yellow on white. */
@Composable
private fun UnreadDot(id: String, modifier: Modifier = Modifier) {
    val c = LocalOmniColors.current
    val unread = str(K.INBOX_UNREAD)
    Box(
        modifier.padding(6.dp).size(10.dp).clip(CircleShape).background(c.danger)
            .semantics { contentDescription = unread }.testTag("activity-unread-$id"),
    )
}

/** A notice as today's inbox row: unread ones are bold with the word "Unread" beside the title. */
@Composable
private fun NoticeRow(n: Notification, onClick: () -> Unit) {
    val c = LocalOmniColors.current
    val unread = n.read_at == null
    val lang = LocalStrings.current.lang
    val unreadWord = str(K.INBOX_UNREAD)
    val label = (if (unread) "$unreadWord. " else "") + "${n.title}. ${n.body}"
    Surface(
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(onClick = onClick)
            .semantics(mergeDescendants = true) { contentDescription = label }
            .testTag("inbox-item-${n.id}"),
        shape = RoundedCornerShape(12.dp),
        color = c.surface,
        border = BorderStroke(1.dp, if (unread) c.text else c.border),
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text(
                    n.title,
                    color = c.text,
                    fontWeight = if (unread) FontWeight.Bold else FontWeight.Normal,
                    modifier = Modifier.weight(1f, fill = false),
                )
                if (unread) {
                    Surface(shape = RoundedCornerShape(10.dp), color = c.accent, modifier = Modifier.padding(start = 8.dp).testTag("activity-unread-${n.id}")) {
                        Text(
                            unreadWord,
                            color = c.onAccent,
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                        )
                    }
                }
            }
            Text(n.body, color = c.muted, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
            Text(formatWhen(n.created_at, lang), color = c.muted, style = MaterialTheme.typography.bodySmall)
        }
    }
}
