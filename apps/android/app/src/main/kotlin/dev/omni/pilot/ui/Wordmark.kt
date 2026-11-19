package dev.omni.pilot.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import dev.omni.pilot.R

/** The product name, the logo's accessible name. A constant, not a catalog string: it changes with D372. */
const val WORDMARK = "GymBro"

/**
 * The app's mark on the sign-in screen: the barbell plate (D373, D475), centred. It is a picture with one
 * ink, so it is never mirrored in Hebrew/RTL. 112 dp square (the plate fills about three quarters of the
 * picture): the plate reads at that size and the phone field stays on screen at a large font scale.
 */
@Composable
fun Wordmark(modifier: Modifier = Modifier) {
    Image(
        painterResource(R.drawable.brand_gymbro_logo),
        contentDescription = WORDMARK,
        modifier = modifier.fillMaxWidth().wrapContentWidth().size(112.dp).testTag("wordmark"),
    )
}
