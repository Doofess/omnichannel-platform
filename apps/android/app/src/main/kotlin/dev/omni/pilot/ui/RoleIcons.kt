package dev.omni.pilot.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** The icon drawn before a staff role's word, keyed by the role's wire name (display only, D335). A member or an unknown word has none. */
fun roleIcon(role: String): ImageVector? = when (role) {
    "trainer" -> AppIcons.Barbell
    "consultant" -> AppIcons.ClipboardText
    "receptionist" -> AppIcons.Waiter
    "manager" -> AppIcons.Briefcase
    "vice_manager" -> AppIcons.ShieldCheck
    "fitness_manager" -> AppIcons.Medal
    "area_manager" -> AppIcons.GlobeHemisphereEast
    "chain_admin" -> AppIcons.Crown
    else -> null
}

/**
 * A role's word with its icon before it (the start side in both languages), both in [color]; the icon is decoration (no
 * description, the word is read once). A member or an unknown word draws no icon and no gap. The icon and the word are one
 * row, so a line never ends on the icon alone. Tags: the icon `role-icon-<role>`, the word `role-word-<role>`.
 */
@Composable
fun RoleWord(role: String, word: String, color: Color, style: TextStyle, modifier: Modifier = Modifier, iconSize: Dp = 20.dp) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        roleIcon(role)?.let { icon ->
            Icon(icon, contentDescription = null, tint = color, modifier = Modifier.size(iconSize).drawsIcon("role-icon-$role", icon))
        }
        Text(word, color = color, style = style, modifier = Modifier.testTag("role-word-$role"))
    }
}

/**
 * A person's roles ([roles]: wire name to word) as [RoleWord]s with [separator] after each but the last. The separator
 * stays with the word before it and the line wraps between roles, so a wrapped line never starts with one. The space on
 * each side of the separator is one word space of [style], measured, so the two gaps are equal and the line reads like
 * the old " · " text. The separator is the trimmed [separator], drawn but not announced: it keeps its tag `role-separator-<role>` (of the role it follows)
 * and gives screen readers no text, so a listener hears the words only.
 *
 * [trailing] (the staff list's tenure) is drawn after the last role with the same separator before it, as one more item of the
 * line, so a wrapped line never starts with the separator and it is read with the words when the line is merged.
 *
 * With [merge] (the default) the line is one accessibility node that reads the words. Pass `merge = false` inside a
 * tappable or selectable parent: a parent cannot merge a child that merges itself, so the words would become a separate
 * swipe stop; unmerged, they are read as part of the parent.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun RoleLine(
    roles: List<Pair<String, String>>,
    color: Color,
    style: TextStyle,
    modifier: Modifier = Modifier,
    separator: String = " · ",
    merge: Boolean = true,
    trailing: String? = null,
) {
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val space = remember(style, density, measurer) {
        // A space measured between two letters, so trailing-space handling cannot make it zero.
        with(density) { (measurer.measure("a a", style).size.width - measurer.measure("aa", style).size.width).toDp() }
    }
    val mark = separator.trim()
    FlowRow(
        if (merge) modifier.semantics(mergeDescendants = true) {} else modifier,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        roles.forEachIndexed { i, (role, word) ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                RoleWord(role, word, color, style, iconSize = 20.dp)
                if (i < roles.lastIndex || trailing != null) {
                    Spacer(Modifier.width(space))
                    if (mark.isNotEmpty()) {
                        Text(mark, color = color, style = style, modifier = Modifier.testTag("role-separator-$role").clearAndSetSemantics {})
                        Spacer(Modifier.width(space))
                    }
                }
            }
        }
        if (trailing != null) {
            Text(trailing, color = color, style = style, modifier = Modifier.testTag("role-trailing"))
        }
    }
}
