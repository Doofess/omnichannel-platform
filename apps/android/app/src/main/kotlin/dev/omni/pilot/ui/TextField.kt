package dev.omni.pilot.ui

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.LayoutDirection
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * A single-line text field, or a multi-line one with [multiline] (at least three lines tall; the reason fields, as Expo's).
 * [maxLength] stops input at that many characters. [ltr] forces `LocalLayoutDirection = Ltr` and `textDirection = Ltr` for phone numbers,
 * emails and codes inside a right-to-left screen. The label and [error] (shown under the field) keep the screen's own direction.
 */
@Composable
fun OmniTextField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    keyboard: KeyboardType = KeyboardType.Text,
    ltr: Boolean = false,
    secure: Boolean = false,
    error: String? = null,
    enabled: Boolean = true,
    multiline: Boolean = false,
    maxLength: Int? = null,
) {
    val c = LocalOmniColors.current
    val outer = LocalLayoutDirection.current
    val direction = if (ltr) LayoutDirection.Ltr else outer
    CompositionLocalProvider(LocalLayoutDirection provides direction) {
        OutlinedTextField(
            value = value,
            onValueChange = { next -> onValueChange(if (maxLength != null) next.take(maxLength) else next) },
            modifier = modifier.fillMaxWidth(),
            enabled = enabled,
            singleLine = !multiline,
            minLines = if (multiline) 3 else 1,
            // The label keeps the screen's direction too, so "הדבקת קישור של Google Maps" reads in order; it still sits where the input starts.
            label = { CompositionLocalProvider(LocalLayoutDirection provides outer) { Text(label) } },
            isError = error != null,
            // The error keeps the screen's direction, so a Hebrew message under a left-to-right field reads and aligns right to left.
            supportingText = error?.let {
                { CompositionLocalProvider(LocalLayoutDirection provides outer) { Text(it, Modifier.fillMaxWidth()) } }
            },
            textStyle = LocalTextStyle.current.copy(textDirection = if (ltr) TextDirection.Ltr else TextDirection.Content),
            keyboardOptions = KeyboardOptions(keyboardType = if (secure) KeyboardType.Password else keyboard),
            visualTransformation = if (secure) PasswordVisualTransformation() else VisualTransformation.None,
            colors = OutlinedTextFieldDefaults.colors(
                focusedTextColor = c.text,
                unfocusedTextColor = c.text,
                focusedBorderColor = c.text,
                unfocusedBorderColor = c.border,
                focusedLabelColor = c.text,
                unfocusedLabelColor = c.muted,
                cursorColor = c.text,
                errorBorderColor = c.danger,
                errorLabelColor = c.danger,
                errorSupportingTextColor = c.danger,
            ),
        )
    }
}
