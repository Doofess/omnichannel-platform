package dev.omni.pilot.inbox

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.Notification
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.LocalBottomInset
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.TitleIcons
import dev.omni.pilot.ui.contentBottomPadding
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.launch

/** The in-app inbox, newest first; unread items are marked in words as well as by weight. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun InboxScreen(vm: InboxViewModel, onOpen: (String) -> Unit, modifier: Modifier = Modifier) {
    val state by vm.state.collectAsState()
    val ctx = LocalStrings.current
    val c = LocalOmniColors.current
    val scope = rememberCoroutineScope()
    // The list is current whenever the tab is shown again, and on a pull down.
    LaunchedEffect(vm) { vm.refresh() }

    // Under a bottom bar the list runs behind it: the bottom inset is content padding, so the last item scrolls clear.
    val underBar = LocalBottomInset.current > 0.dp
    val insets = if (underBar) WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal) else WindowInsets.safeDrawing
    val bottom = contentBottomPadding()
    Box(modifier.fillMaxSize().background(c.bg).windowInsetsPadding(insets).testTag("inbox")) {
        PullToRefreshBox(
            isRefreshing = state.busy && state.loaded,
            onRefresh = { scope.launch { vm.refresh() } },
            modifier = Modifier.fillMaxSize(),
        ) {
            LazyColumn(
                Modifier.fillMaxSize().padding(horizontal = 16.dp).testTag("inbox-list"),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(top = 24.dp, bottom = bottom),
            ) {
                item {
                    // The tab's icon beside its title (D437): decoration, the title says it.
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(TitleIcons.Notifications, contentDescription = null, tint = c.text, modifier = Modifier.size(24.dp).testTag("title-icon"))
                        Text(
                            str(K.INBOX_TITLE),
                            style = MaterialTheme.typography.headlineSmall,
                            color = c.text,
                            modifier = Modifier.semantics { heading() },
                        )
                    }
                }
                state.error?.let { ref ->
                    item { Banner(resolveError(ref, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("inbox-error")) }
                }
                if (state.loaded && state.items.isEmpty()) {
                    item { MutedText(str(K.INBOX_EMPTY), Modifier.testTag("inbox-empty")) }
                }
                items(state.items, key = { it.id }) { n -> InboxRow(n) { onOpen(n.id) } }
                if (state.hasMore) {
                    item {
                        OmniButton(
                            str(K.INBOX_LOAD_MORE),
                            onClick = { scope.launch { vm.loadMore() } },
                            variant = ButtonVariant.Secondary,
                            busy = state.busy,
                            modifier = Modifier.testTag("inbox-load-more"),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun InboxRow(n: Notification, onClick: () -> Unit) {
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
                    Surface(shape = RoundedCornerShape(10.dp), color = c.accent, modifier = Modifier.padding(start = 8.dp)) {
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
