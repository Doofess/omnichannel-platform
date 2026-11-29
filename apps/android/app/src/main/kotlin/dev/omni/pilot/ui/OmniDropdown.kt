package dev.omni.pilot.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.text.BasicText
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuAnchorType
import androidx.compose.material3.ExposedDropdownMenu
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * One entry of an [OmniDropdown]: [note] is said after the [text] of its menu entry (a busy mark, in words). A not [enabled]
 * entry is drawn muted, cannot be picked and still shows its note (the reason).
 */
data class DropdownOption(val id: String, val text: String, val note: String? = null, val enabled: Boolean = true)

/**
 * A read-only field that opens a menu, drawn like [OmniTextField] (outlined, the label on the border, one line with an
 * ellipsis). Nothing chosen shows "Choose". One option that is the chosen one is fixed: shown, no menu. A disabled field
 * (or one without options) opens nothing. Tags: [tag] on the field, `"$tag-<id>"` on each menu entry.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OmniDropdown(
    label: String,
    options: List<DropdownOption>,
    selected: String?,
    onPick: (String) -> Unit,
    tag: String,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    /** The red star after the label; drawn only while the field is usable. */
    required: Boolean = false,
) {
    val c = LocalOmniColors.current
    val current = options.firstOrNull { it.id == selected }
    val shown = current?.text ?: str(K.COMMON_CHOOSE)
    val fixed = current != null && options.size == 1
    val usable = enabled && options.isNotEmpty()
    val interactive = usable && !fixed
    // A field that always holds a value (one option, already chosen) has no star (D503).
    val starred = required && usable && !fixed
    val requiredSpoken = str(K.COMMON_REQUIRED_FIELD)
    var open by remember { mutableStateOf(false) }
    val source = remember { MutableInteractionSource() }
    ExposedDropdownMenuBox(
        expanded = open && interactive,
        onExpandedChange = { if (interactive) open = it },
        modifier = modifier.fillMaxWidth(),
    ) {
        val colors = OutlinedTextFieldDefaults.colors(
            focusedTextColor = c.text,
            unfocusedTextColor = c.text,
            disabledTextColor = c.muted,
            focusedBorderColor = c.text,
            unfocusedBorderColor = c.border,
            disabledBorderColor = c.border,
            focusedLabelColor = c.text,
            unfocusedLabelColor = c.muted,
            disabledLabelColor = c.muted,
            focusedTrailingIconColor = c.text,
            unfocusedTrailingIconColor = c.text,
            disabledTrailingIconColor = c.muted,
        )
        val textColor = if (!usable || current == null) c.muted else c.text
        Box(
            Modifier
                .menuAnchor(ExposedDropdownMenuAnchorType.PrimaryNotEditable, enabled = interactive)
                .fillMaxWidth()
                .testTag(tag)
                .semantics(mergeDescendants = true) {
                    // The field reads its description, not the label's text, so the star's spoken text goes here too.
                    contentDescription = if (starred) "$label, $requiredSpoken, $shown" else "$label, $shown"
                    if (interactive) role = Role.DropdownList
                    if (!usable) disabled()
                },
        ) {
            OutlinedTextFieldDefaults.DecorationBox(
                value = shown,
                innerTextField = {
                    BasicText(
                        shown,
                        style = LocalTextStyle.current.copy(color = textColor),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        color = { textColor },
                        modifier = Modifier.fillMaxWidth(),
                    )
                },
                enabled = usable,
                singleLine = true,
                visualTransformation = VisualTransformation.None,
                interactionSource = source,
                label = { Text(requiredLabel(label, starred), maxLines = 1, overflow = TextOverflow.Ellipsis) },
                trailingIcon = if (fixed) null else ({ ExposedDropdownMenuDefaults.TrailingIcon(expanded = open && interactive) }),
                colors = colors,
            )
        }
        ExposedDropdownMenu(
            expanded = open && interactive,
            onDismissRequest = { open = false },
            containerColor = c.bg,
            border = BorderStroke(0.5.dp, c.border),
        ) {
            for (o in options) {
                val on = o.id == selected
                val textColor = if (o.enabled) c.text else c.muted
                DropdownMenuItem(
                    text = {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                o.text, color = textColor, maxLines = 1, overflow = TextOverflow.Ellipsis,
                                fontWeight = if (on) FontWeight.Bold else FontWeight.Normal,
                                modifier = Modifier.weight(1f, fill = false),
                            )
                            o.note?.let { Text(it, color = c.muted, maxLines = 1) }
                        }
                    },
                    enabled = o.enabled,
                    onClick = { open = false; onPick(o.id) },
                    trailingIcon = if (on) ({ Icon(AppIcons.Check, contentDescription = null, tint = c.text) }) else null,
                    modifier = Modifier.heightIn(min = 48.dp).semantics { this.selected = on; if (!o.enabled) disabled() }.testTag("$tag-${o.id}"),
                )
            }
        }
    }
}
