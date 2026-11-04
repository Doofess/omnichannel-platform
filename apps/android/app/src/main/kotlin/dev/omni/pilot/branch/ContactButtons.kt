package dev.omni.pilot.branch

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.BranchInfo
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.isolate

/**
 * Reception and customer-service calls (dialler, the number isolated), WhatsApp, and Google Maps / Waze. A button shows
 * only when its data is there and, for links, is `https://`. Tags `branch-call-reception`, `branch-call-customer-service`,
 * `branch-whatsapp`, `branch-map-google`, `branch-map-waze`.
 */
@Composable
fun ContactButtons(info: BranchInfo, links: ExternalLinks, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        info.phones.reception?.let { p ->
            OmniButton(
                "${str(K.BRANCH_RECEPTION)} ${isolate(p.e164)}",
                onClick = { links.dial(p.tel_url) },
                modifier = Modifier.testTag("branch-call-reception"),
            )
        }
        info.phones.customer_service?.let { p ->
            OmniButton(
                "${str(K.BRANCH_CUSTOMER_SERVICE)} ${isolate(p.e164)}",
                onClick = { links.dial(p.tel_url) },
                variant = ButtonVariant.Secondary,
                modifier = Modifier.testTag("branch-call-customer-service"),
            )
        }
        info.whatsapp_url?.takeIf { isHttps(it) }?.let { url ->
            OmniButton(str(K.BRANCH_CONTACT_WHATS_APP), onClick = { links.open(url) }, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("branch-whatsapp"))
        }
        info.map_links?.google?.takeIf { isHttps(it) }?.let { url ->
            OmniButton(str(K.BRANCH_MAPS_GOOGLE), onClick = { links.open(url) }, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("branch-map-google"))
        }
        info.map_links?.waze?.takeIf { isHttps(it) }?.let { url ->
            OmniButton(str(K.BRANCH_MAPS_WAZE), onClick = { links.open(url) }, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("branch-map-waze"))
        }
    }
}
