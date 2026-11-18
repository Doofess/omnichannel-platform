package dev.omni.pilot.ui

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import dev.omni.pilot.ui.theme.LocalOmniColors

/** The product name on the sign-in screen. A constant, not a catalog string: it changes with D372. */
const val WORDMARK = "GymBro"

/** The name in type: the one bold element of the sign-in screen. Always left to right, centred. */
@Composable
fun Wordmark(modifier: Modifier = Modifier) {
    Text(
        WORDMARK,
        modifier = modifier.fillMaxWidth().testTag("wordmark"),
        color = LocalOmniColors.current.text,
        textAlign = TextAlign.Center,
        style = TextStyle(fontSize = 44.sp, fontWeight = FontWeight.Black, letterSpacing = (-0.02).em, textDirection = TextDirection.Ltr),
    )
}
