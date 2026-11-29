package dev.omni.pilot.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import dev.omni.pilot.R
import dev.omni.pilot.ui.theme.Brand
import dev.omni.pilot.ui.theme.LocalBrand

/**
 * The organization's badge, 40 dp, at the end of a title bar (S36). It is decoration: the name beside it says whose it is, so it
 * has no spoken name. Only the Gold's look has one (the file is the supplied badge clipped to its circle); under the GymBro
 * look there is none, because the app's own mark is shown on the sign-in screen only (D373). When D370's operator setting
 * exists it supplies the image here.
 */
@Composable
fun ChainLogo(modifier: Modifier = Modifier) {
    if (LocalBrand.current != Brand.golds) return
    Image(painterResource(R.drawable.brand_golds_logo), contentDescription = null, modifier = modifier.size(40.dp).testTag("chain-logo"))
}
