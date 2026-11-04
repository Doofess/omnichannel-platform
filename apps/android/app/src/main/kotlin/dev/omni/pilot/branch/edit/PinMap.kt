package dev.omni.pilot.branch.edit

import android.content.Context
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.maps.CameraUpdateFactory
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.LatLng
import com.google.maps.android.compose.GoogleMap
import com.google.maps.android.compose.Marker
import com.google.maps.android.compose.rememberCameraPositionState
import com.google.maps.android.compose.rememberUpdatedMarkerState
import dev.omni.pilot.BuildConfig
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str

/** Where the camera starts when no pin is saved: Tel Aviv, city level, with no marker until the manager places one (ruling 16). */
private val TEL_AVIV = LatLng(32.0853, 34.7818)
private const val CITY_ZOOM = 12f
private const val PIN_ZOOM = 16f

/** Whether the Google map can be shown: the build has a Maps key and this phone has Google Play services (ruling 16). */
fun mapsAvailable(context: Context): Boolean =
    BuildConfig.HAS_MAPS_KEY && GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context) == ConnectionResult.SUCCESS

/**
 * The Google map of the location editor. Composed only when [mapsAvailable] says so, never under Robolectric. The marker is
 * draggable; a drag's end and a tap on the map both call [onMove] with the new place. A pin that changes some other way (a
 * pasted link, typed coordinates) moves the camera to it.
 */
@Composable
fun PinMap(pin: LatLng?, onMove: (Double, Double) -> Unit, modifier: Modifier = Modifier) {
    val label = str(K.BRANCH_LOCATION_MAP_LABEL)
    val markerLabel = str(K.BRANCH_LOCATION_DRAG_HINT)
    val first = remember { pin }
    val camera = rememberCameraPositionState {
        position = CameraPosition.fromLatLngZoom(first ?: TEL_AVIV, if (first != null) PIN_ZOOM else CITY_ZOOM)
    }
    // The place the map itself reported last: the camera follows a pin set any other way.
    var fromMap by remember { mutableStateOf<LatLng?>(null) }
    val move = rememberUpdatedState<(Double, Double) -> Unit> { la, ln ->
        fromMap = LatLng(round6(la), round6(ln))
        onMove(la, ln)
    }
    LaunchedEffect(pin) {
        if (pin != null && pin != fromMap) {
            camera.animate(CameraUpdateFactory.newLatLngZoom(pin, maxOf(camera.position.zoom, PIN_ZOOM)))
        }
    }
    val marker = rememberUpdatedMarkerState(pin ?: TEL_AVIV)
    LaunchedEffect(marker) {
        var dragging = false
        snapshotFlow { marker.isDragging }.collect { now ->
            if (dragging && !now) move.value(marker.position.latitude, marker.position.longitude)
            dragging = now
        }
    }
    GoogleMap(
        modifier = modifier.fillMaxWidth().height(280.dp),
        cameraPositionState = camera,
        contentDescription = label,
        onMapClick = { move.value(it.latitude, it.longitude) },
    ) {
        if (pin != null) Marker(state = marker, draggable = true, contentDescription = markerLabel)
    }
}
