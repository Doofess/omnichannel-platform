package dev.omni.pilot.onboarding

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import dev.omni.pilot.account.roleKey
import dev.omni.pilot.auth.RememberedAccount
import dev.omni.pilot.auth.shownIn
import dev.omni.pilot.branch.Avatar
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.strings.formFor
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.formatPhone
import dev.omni.pilot.ui.pressable
import dev.omni.pilot.ui.RoleWord
import dev.omni.pilot.ui.theme.LocalOmniColors

/** The name the card and its dialog use: the remembered name, or the number in its reading form when there is none. */
internal fun RememberedAccount.shownName(): String = name?.takeIf { it.isNotBlank() } ?: formatPhone(phoneE164)

/**
 * The remembered account on the sign-in screen (L19, D455): one full-width surface with the photo (56 dp, round), the
 * initials of the name or a person icon, the name and the number, and an x at the end that asks to forget it. A tap on
 * the card calls [onPick]; [enabled] false (a request runs, or the resend wait counts down) makes it do nothing, and
 * [forgetEnabled] false does the same for the x. The name ends in an ellipsis after one line, the branch line after two
 * (so a long branch name cannot push the role out of view), the number always reads left to right (D439), and the x
 * keeps its 48 dp target inside the card at any font size.
 * Tags: `remembered-card` (the tap area), `remembered-name`, `remembered-branch` (the branch in the screen's language), then for staff a bullet and their role word with its icon (`role-word-<role>`, in their own form of address, D456, D457), `remembered-phone`, `remembered-forget`.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun RememberedCard(
    account: RememberedAccount,
    enabled: Boolean,
    forgetEnabled: Boolean,
    onPick: () -> Unit,
    onForget: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = LocalOmniColors.current
    val shape = RoundedCornerShape(12.dp)
    val shown = account.shownName()
    val named = account.name?.takeIf { it.isNotBlank() }
    val pickLabel = str(K.AUTH_REMEMBERED_PICK, "name" to shown)
    val forgetLabel = str(K.AUTH_REMEMBERED_FORGET_PHONE, "name" to shown)
    val bitmap = remember(account.photo) {
        account.photo?.let { runCatching { BitmapFactory.decodeByteArray(it, 0, it.size) }.getOrNull() }?.asImageBitmap()
    }
    Row(
        modifier.fillMaxWidth().shadow(2.dp, shape).clip(shape).background(c.surface).border(1.dp, c.border, shape),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // The tap area takes all the width the x leaves; the dim shows that it is waiting.
        Row(
            Modifier.weight(1f).heightIn(min = 80.dp)
                .alpha(if (enabled) 1f else 0.55f)
                .pressable(onClick = onPick, enabled = enabled)
                .semantics { contentDescription = pickLabel }
                .padding(start = 16.dp, top = 12.dp, bottom = 12.dp, end = 4.dp)
                .testTag("remembered-card"),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val face = Modifier.size(56.dp).clip(CircleShape)
            when {
                bitmap != null -> Image(bitmap, contentDescription = null, modifier = face, contentScale = ContentScale.Crop)
                named != null -> Avatar(named, 56.dp)
                else -> Box(face.background(c.border), contentAlignment = Alignment.Center) {
                    Icon(AppIcons.User, contentDescription = null, tint = c.text, modifier = Modifier.size(28.dp))
                }
            }
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                if (named != null) {
                    Text(
                        named,
                        modifier = Modifier.testTag("remembered-name"),
                        color = c.text,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                val strings = LocalStrings.current
                // The branch, then a bullet and the role the person last worked as in their own form of address (D457); a member
                // has no role, so no bullet; an unread branch leaves the role alone.
                val branchName = account.branch?.shownIn(strings.lang)
                val role = account.role
                if (branchName != null || role != null) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        if (branchName != null) {
                            Text(
                                branchName,
                                modifier = Modifier.testTag("remembered-branch"),
                                color = c.muted,
                                style = MaterialTheme.typography.bodyMedium,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        if (role != null) {
                            // The bullet stays with the role, so the line wraps before the bullet, never after it.
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                if (branchName != null) Text("•", color = c.muted, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.testTag("remembered-bullet").clearAndSetSemantics {})
                                RoleWord(
                                    role.wire, Strings.tAbout(formFor(account.form?.name), roleKey(role), strings),
                                    c.muted, MaterialTheme.typography.bodyMedium,
                                )
                            }
                        }
                    }
                }
                // The number is its own left-to-right island; the column still places it at the start of the screen's direction.
                CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
                    Text(
                        formatPhone(account.phoneE164),
                        modifier = Modifier.testTag("remembered-phone"),
                        color = if (named != null) c.muted else c.text,
                        style = if (named != null) MaterialTheme.typography.bodyMedium else MaterialTheme.typography.titleMedium,
                        maxLines = 1,
                    )
                }
            }
        }
        Box(
            Modifier.padding(horizontal = 4.dp).size(48.dp)
                .alpha(if (forgetEnabled) 1f else 0.55f)
                .clickable(enabled = forgetEnabled, role = Role.Button, onClick = onForget)
                .semantics { contentDescription = forgetLabel }
                .testTag("remembered-forget"),
            contentAlignment = Alignment.Center,
        ) {
            Icon(AppIcons.X, contentDescription = null, tint = c.muted, modifier = Modifier.size(20.dp))
        }
    }
}
