package dev.omni.pilot.branch

import androidx.annotation.DrawableRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.BranchInfo
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.appointments.detail.dialOrNote
import dev.omni.pilot.appointments.detail.openOrNote
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.WhatsAppButton
import dev.omni.pilot.ui.OmniMarkButton
import dev.omni.pilot.ui.formatPhone
import dev.omni.pilot.ui.isolate

/**
 * Each map app's own mark for its round button (D416). A mark is a drawable made from the file the brand itself supplies,
 * and it is set only once that brand has approved its use in this app: without one, the button shows the app's name in words.
 */
data class MapMarks(@DrawableRes val google: Int? = null, @DrawableRes val waze: Int? = null) {
    companion object {
        /**
         * The marks this app may show. To switch a button to its round form, add the brand's file under `res/drawable`
         * and name it here, e.g. `MapMarks(google = R.drawable.brand_google_maps, waze = R.drawable.brand_waze)`.
         */
        val Approved = MapMarks()
    }
}

/**
 * WhatsApp (the branch's own number, D411; a WhatsApp-green button with WhatsApp's logo, D460), the customer-service call (dialler, the number isolated), and Google Maps / Waze.
 * A button shows only when its data is there and, for links, is `https://`. A map app with a mark in [marks] is a round
 * button with that mark and no words, its name as the label, in one row with the other round one; a map app without a mark
 * keeps its word button. Tags `branch-whatsapp`, `branch-call-customer-service`, `branch-map-google`, `branch-map-waze`.
 */
@Composable
fun ContactButtons(info: BranchInfo, links: ExternalLinks, modifier: Modifier = Modifier, marks: MapMarks = MapMarks.Approved) {
    val maps = listOfNotNull(
        info.map_links?.google?.takeIf { isHttps(it) }?.let { MapButton("branch-map-google", str(K.BRANCH_MAPS_GOOGLE), it, marks.google) },
        info.map_links?.waze?.takeIf { isHttps(it) }?.let { MapButton("branch-map-waze", str(K.BRANCH_MAPS_WAZE), it, marks.waze) },
    )
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        info.whatsapp_url?.takeIf { isHttps(it) }?.let { url ->
            WhatsAppButton(str(K.BRANCH_CONTACT_WHATS_APP), onClick = { links.openOrNote(url) }, modifier = Modifier.testTag("branch-whatsapp"))
        }
        info.phones.customer_service?.let { p ->
            OmniButton(
                "${str(K.BRANCH_CUSTOMER_SERVICE)} ${isolate(formatPhone(p.e164))}",
                onClick = { links.dialOrNote(p.tel_url) },
                variant = ButtonVariant.Secondary,
                modifier = Modifier.testTag("branch-call-customer-service"),
                icon = AppIcons.PhoneCall,
            )
        }
        maps.filter { it.mark == null }.forEach { m ->
            OmniButton(m.name, onClick = { links.openOrNote(m.url) }, variant = ButtonVariant.Secondary, modifier = Modifier.testTag(m.tag))
        }
        val round = maps.filter { it.mark != null }
        if (round.isNotEmpty()) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                round.forEach { m ->
                    OmniMarkButton(painterResource(m.mark!!), m.name, onClick = { links.openOrNote(m.url) }, modifier = Modifier.testTag(m.tag))
                }
            }
        }
    }
}

private class MapButton(val tag: String, val name: String, val url: String, @DrawableRes val mark: Int?)
