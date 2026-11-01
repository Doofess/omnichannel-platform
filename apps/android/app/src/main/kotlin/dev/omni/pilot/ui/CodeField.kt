package dev.omni.pilot.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.omni.pilot.ui.theme.LocalOmniColors

/** [length] boxes over one hidden text field; digits only, left to right in any language. */
@Composable
fun CodeField(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    length: Int = 6,
    onComplete: (String) -> Unit = {},
) {
    val c = LocalOmniColors.current
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        BasicTextField(
            value = value,
            onValueChange = { raw ->
                val digits = raw.filter { it in '0'..'9' }.take(length)
                if (digits != value) {
                    onValueChange(digits)
                    if (digits.length == length) onComplete(digits)
                }
            },
            modifier = modifier.fillMaxWidth(),
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
            textStyle = TextStyle(color = c.text),
            cursorBrush = SolidColor(c.text),
            decorationBox = { _ ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally)) {
                    for (i in 0 until length) {
                        Surface(
                            modifier = Modifier.width(44.dp).height(52.dp),
                            shape = RoundedCornerShape(8.dp),
                            color = c.surface,
                            border = BorderStroke(if (i == value.length) 2.dp else 1.dp, if (i == value.length) c.text else c.border),
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Text(value.getOrNull(i)?.toString().orEmpty(), color = c.text, fontSize = 22.sp)
                            }
                        }
                    }
                }
            },
        )
    }
}
