package dev.omni.pilot.branch.edit

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.google.android.gms.maps.model.LatLng
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.appointments.detail.openOrNote
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.members.fieldTarget
import dev.omni.pilot.members.rememberFieldTarget
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.launch

/**
 * The map-pin editor as a full screen (plan 37b ruling 16; port of `LocationDialog.tsx`). The paste field, the latitude and
 * longitude fields (left to right) and Save work with or without a map. When [mapAvailable] (a build with a Maps key and Google
 * Play services) the [map] slot shows above them: it gets the pin (null while none is set) and reports a drag or a tap through
 * `onMove`. "Check in Maps" opens [googleMapsCheckHref] through [links]. Remove pin asks first in a window that cannot be
 * dismissed while the write is out. [onDone] runs once after a save or a remove. Android's back leaves without saving, and is swallowed while
 * a write is out.
 * Tags: `location-screen`, `location-loading`, `location-error`, `location-retry`, `location-map`,
 * `location-map-hint`, `location-paste`, `location-lat`, `location-lng`, `location-check`, `location-save`, `location-remove`,
 * `location-remove-dialog`, `location-remove-error`, `location-remove-cancel`, `location-remove-confirm`.
 */
@Composable
fun LocationEditScreen(
    model: LocationEditModel,
    links: ExternalLinks,
    mapAvailable: Boolean,
    map: @Composable (pin: LatLng?, onMove: (Double, Double) -> Unit) -> Unit,
    onDone: () -> Unit,
) {
    val state by model.state.collectAsState()
    val scope = rememberCoroutineScope()
    LaunchedEffect(model) { model.load() }
    // Leaving while a write is out would hide its outcome; the system back waits, as Back does.
    BackHandler(enabled = state.busy) {}
    LaunchedEffect(state.done) { if (state.done) onDone() }
    var removing by rememberSaveable { mutableStateOf(false) }
    // True while a finger is down on the map: the page must not scroll under a map pan or a pin drag.
    var mapTouched by remember { mutableStateOf(false) }
    Box(Modifier.fillMaxSize().testTag("location-screen")) {
        Screen(title = str(K.BRANCH_EDIT_LOCATION_TITLE), icon = AppIcons.MapTrifold,
            scrollEnabled = !mapTouched,
            // Save stays at the bottom of the page, above the tab bar (S29), also while the map holds the scroll.
            pinned = if (state.info != null) {
                {
                    OmniButton(
                        str(K.BRANCH_EDIT_SAVE),
                        onClick = model::save,
                        busy = state.busy,
                        enabled = state.pin() != null,
                        modifier = Modifier.testTag("location-save"),
                        icon = AppIcons.FloppyDisk,
                    )
                }
            } else null,
        ) {
            if (state.info == null) {
                val error = state.error
                if (error == null) {
                    Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(Modifier.testTag("location-loading"))
                    }
                } else {
                    Banner(resolveError(error, LocalStrings.current), tone = BannerTone.Danger, modifier = Modifier.testTag("location-error"))
                    OmniButton(str(K.COMMON_RETRY), onClick = { scope.launch { model.load() } }, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("location-retry"))
                }
            } else {
                Form(model, state, links, mapAvailable, map, showError = !removing, onMapTouch = { mapTouched = it }, onRemove = { removing = true })
            }
        }
        if (removing && state.info?.location != null) {
            RemoveDialog(model, state, onClose = { removing = false })
        }
    }
}

@Composable
private fun Form(
    model: LocationEditModel,
    state: LocationEditState,
    links: ExternalLinks,
    mapAvailable: Boolean,
    map: @Composable (pin: LatLng?, onMove: (Double, Double) -> Unit) -> Unit,
    showError: Boolean,
    onMapTouch: (Boolean) -> Unit,
    onRemove: () -> Unit,
) {
    val pin = state.pin()
    val bannerAt = rememberFieldTarget()
    // Save is pinned, so the error can be out of view (constraint 18); the remove dialog shows its own.
    LaunchedEffect(state.error) { if (state.error != null && showError) bannerAt.reveal() }
    if (showError) {
        state.error?.let { Banner(resolveError(it, LocalStrings.current), tone = BannerTone.Danger, modifier = Modifier.fieldTarget(bannerAt).testTag("location-error")) }
    }
    if (mapAvailable) {
        val latLng = remember(pin) { pin?.let { LatLng(it.lat, it.lng) } }
        Box(Modifier.fillMaxWidth().watchTouch(onMapTouch).testTag("location-map")) { map(latLng, model::moved) }
        MutedText(str(K.BRANCH_LOCATION_DRAG_HINT), Modifier.testTag("location-map-hint"))
    }
    OmniTextField(
        value = state.paste,
        onValueChange = model::paste,
        label = str(K.BRANCH_LOCATION_PASTE),
        modifier = Modifier.testTag("location-paste"),
        keyboard = KeyboardType.Uri,
        ltr = true,
        error = state.pasteError?.let { str(it) },
        enabled = !state.busy,
    )
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        OmniTextField(
            value = state.lat,
            onValueChange = { model.typed(it, model.state.value.lng) },
            label = str(K.BRANCH_LOCATION_LAT),
            modifier = Modifier.weight(1f).testTag("location-lat"),
            required = true,
            keyboard = KeyboardType.Decimal,
            ltr = true,
            enabled = !state.busy,
        )
        OmniTextField(
            value = state.lng,
            onValueChange = { model.typed(model.state.value.lat, it) },
            label = str(K.BRANCH_LOCATION_LNG),
            modifier = Modifier.weight(1f).testTag("location-lng"),
            required = true,
            keyboard = KeyboardType.Decimal,
            ltr = true,
            enabled = !state.busy,
        )
    }
    OmniButton(
        str(K.BRANCH_LOCATION_CHECK),
        onClick = { if (pin != null) links.openOrNote(googleMapsCheckHref(pin.lat, pin.lng, state.placeRef)) },
        variant = ButtonVariant.Secondary,
        enabled = pin != null,
        modifier = Modifier.testTag("location-check"),
    )
    if (state.info?.location != null) {
        OmniButton(
            str(K.BRANCH_LOCATION_REMOVE),
            onClick = onRemove,
            variant = ButtonVariant.Danger,
            enabled = !state.busy,
            modifier = Modifier.testTag("location-remove"),
        )
    }
}

@Composable
private fun RemoveDialog(model: LocationEditModel, state: LocationEditState, onClose: () -> Unit) {
    val c = LocalOmniColors.current
    OmniDialog(
        title = str(K.BRANCH_LOCATION_REMOVE_TITLE),
        onDismiss = onClose,
        dismissEnabled = !state.busy,
        canDismiss = { !model.state.value.busy },
        testTag = "location-remove-dialog",
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            state.error?.let { Banner(resolveError(it, LocalStrings.current), tone = BannerTone.Danger, modifier = Modifier.testTag("location-remove-error")) }
            Text(str(K.BRANCH_LOCATION_REMOVE_CONFIRM), color = c.text, style = MaterialTheme.typography.bodyLarge)
            OmniButton(
                str(K.COMMON_CANCEL),
                onClick = onClose,
                variant = ButtonVariant.Secondary,
                enabled = !state.busy,
                modifier = Modifier.testTag("location-remove-cancel"),
            )
            OmniButton(
                str(K.BRANCH_LOCATION_REMOVE),
                onClick = model::removePin,
                variant = ButtonVariant.Danger,
                busy = state.busy,
                modifier = Modifier.testTag("location-remove-confirm"),
            )
        }
    }
}

/** Reports whether any finger is down on this node, without consuming anything: the touch still reaches the map. */
private fun Modifier.watchTouch(onTouch: (Boolean) -> Unit): Modifier = pointerInput(Unit) {
    awaitPointerEventScope {
        while (true) {
            val event = awaitPointerEvent(PointerEventPass.Initial)
            onTouch(event.changes.any { it.pressed })
        }
    }
}
