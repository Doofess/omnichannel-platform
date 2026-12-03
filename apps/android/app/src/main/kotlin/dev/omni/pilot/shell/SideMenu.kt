package dev.omni.pilot.shell

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.omni.pilot.R
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.api.model.StaffCardPhoto
import dev.omni.pilot.api.myCard
import dev.omni.pilot.branch.Avatar
import dev.omni.pilot.home.displayNameFor
import dev.omni.pilot.media.RemoteImage
import dev.omni.pilot.staff.isStaff
import dev.omni.pilot.upload.discardCapture
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * The side menu's sheet (S35, D528), tagged and readable while [open]: the round photo, the name and the acting-role line, then Branch, Settings and, for a member whose branch
 * has an https customer-service WhatsApp link ([customerServiceUrl] non-null), Customer service with the WhatsApp logo, which hands
 * that link to [onCustomerService]. The sheet is
 * tagged `shell-menu`; the header parts `shell-menu-photo`, `shell-menu-name` and `shell-menu-role`; the items
 * `shell-menu-branch`, `shell-menu-settings` and `shell-menu-customer-service`; the round close button (spoken `shell.menu.close`) `shell-menu-close`.
 */
@Composable
fun SideMenuSheet(
    open: Boolean,
    name: String?,
    roleLine: String?,
    photo: @Composable () -> Unit,
    onBranch: () -> Unit,
    onSettings: () -> Unit,
    customerServiceUrl: String? = null,
    onCustomerService: (String) -> Unit = {},
    onClose: () -> Unit,
) {
    val c = LocalOmniColors.current
    val closeLabel = str(K.SHELL_MENU_CLOSE)
    ModalDrawerSheet(if (open) Modifier.testTag("shell-menu") else Modifier.clearAndSetSemantics {}, drawerContainerColor = c.bg, drawerContentColor = c.text) {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
                Box(Modifier.weight(1f).testTag("shell-menu-photo")) { photo() }
                Surface(
                    onClick = onClose,
                    modifier = Modifier.size(48.dp).semantics { contentDescription = closeLabel }.testTag("shell-menu-close"),
                    shape = CircleShape,
                    color = c.surface,
                    contentColor = c.text,
                    border = BorderStroke(0.5.dp, c.border),
                ) {
                    Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) { Icon(AppIcons.X, contentDescription = null, tint = c.text) }
                }
            }
            if (!name.isNullOrBlank()) {
                Text(name, color = c.text, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, modifier = Modifier.testTag("shell-menu-name"))
            }
            if (!roleLine.isNullOrBlank()) {
                Text(roleLine, color = c.muted, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.testTag("shell-menu-role"))
            }
        }
        MenuItem(str(K.TABS_BRANCH), "shell-menu-branch", onBranch) { Icon(AppIcons.MapPin, contentDescription = null, tint = c.text, modifier = Modifier.size(24.dp)) }
        MenuItem(str(K.TABS_SETTINGS), "shell-menu-settings", onSettings) { Icon(AppIcons.GearSix, contentDescription = null, tint = c.text, modifier = Modifier.size(24.dp)) }
        if (customerServiceUrl != null) {
            // The official WhatsApp logo, never recoloured (D460).
            MenuItem(
                str(K.BRANCH_CUSTOMER_SERVICE), "shell-menu-customer-service", { onCustomerService(customerServiceUrl) },
                Modifier.semantics { this[MenuServiceUrl] = customerServiceUrl },
            ) {
                Image(painterResource(R.drawable.brand_whatsapp), contentDescription = null, modifier = Modifier.size(24.dp).testTag("button-logo"))
            }
        }
    }
}

@Composable
private fun MenuItem(text: String, tag: String, onClick: () -> Unit, modifier: Modifier = Modifier, leading: @Composable () -> Unit) {
    val c = LocalOmniColors.current
    Row(
        modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(role = Role.Button, onClick = onClick).padding(horizontal = 24.dp).testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        leading()
        Text(text, color = c.text, style = MaterialTheme.typography.bodyLarge)
    }
}

/** The photo link the menu's header shows, for tests: empty while it shows the initials. */
internal val MenuPhotoUrl = SemanticsPropertyKey<String>("MenuPhotoUrl")

/** The link the Customer service row opens, for tests: the same value its tap hands on, so a test can wait for a new one. */
internal val MenuServiceUrl = SemanticsPropertyKey<String>("MenuServiceUrl")

/**
 * The round 56 dp photo of the menu's header: a member's own photo while the acting role is member (the model Settings keeps,
 * read once), a staff member's card photo otherwise, read again at each open; the initials when there is none or none could be read.
 */
@Composable
internal fun MenuPhoto(me: Me, branchId: String, role: ActingRole?, services: AppServices, active: Boolean) {
    val c = LocalOmniColors.current
    val name = displayNameFor(me, branchId, role).orEmpty()
    val entry = me.branches.firstOrNull { it.branch_id == branchId }
    var mediaUrl: String? = null
    var smallUrl: String? = null
    val memberId = entry?.member_id
    if (role == ActingRole.member && memberId != null) {
        val app = androidx.compose.ui.platform.LocalContext.current.applicationContext
        val model = services.retained("Home:myPhoto:$memberId") { services.myPhoto(memberId) { discardCapture(app, it) } }
        LaunchedEffect(model, active) { if (active) model.load() }
        val stored = model.state.collectAsState().value.photo
        mediaUrl = stored?.url
        smallUrl = stored?.small_url
    } else if (role != null && role.isStaff() && entry?.staff_id != null) {
        // Each open reads the card again; the last photo read stays on show meanwhile, as the menu closes, and when a read fails.
        var card by remember(branchId, role) { mutableStateOf<StaffCardPhoto?>(null) }
        LaunchedEffect(branchId, role, active) {
            if (!active) return@LaunchedEffect
            try {
                card = services.api.myCard(branchId, role).photo
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (_: Exception) {
                // Keeps the photo shown (the initials when none was read).
            }
        }
        mediaUrl = card?.url
        smallUrl = card?.small_url
    }
    Box(Modifier.size(56.dp).clip(CircleShape).background(c.border).semantics { this[MenuPhotoUrl] = mediaUrl.orEmpty() }) {
        RemoteImage(
            mediaId = mediaUrl?.substringBefore('?'),
            url = mediaUrl,
            smallUrl = smallUrl,
            contentDescription = null,
            modifier = Modifier.matchParentSize(),
            targetPx = 168,
            fallback = { Avatar(name, 56.dp) },
        )
    }
}
