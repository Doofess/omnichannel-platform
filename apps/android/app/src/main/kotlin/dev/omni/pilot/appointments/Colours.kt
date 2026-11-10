package dev.omni.pilot.appointments

import dev.omni.pilot.api.model.AppointmentTypeKind
import dev.omni.pilot.api.model.Key
import dev.omni.pilot.strings.K

/** The six swatches a person can pick, in the order the window lists them. */
val COLOUR_CHOICES: List<Key> = listOf(Key.BLUE, Key.TEAL, Key.VIOLET, Key.ORANGE, Key.BERRY, Key.GRAPHITE)

/** The colour a type of this kind has until its viewer picks another (the server's own default; any other kind is graphite). */
fun defaultColourKey(kind: AppointmentTypeKind): Key = when (kind) {
    AppointmentTypeKind.TRAINER_SESSION -> Key.BLUE
    AppointmentTypeKind.COUPLES_SESSION -> Key.TEAL
    AppointmentTypeKind.CONSULTANT_MEETING -> Key.BERRY
    else -> Key.GRAPHITE
}

/** The colour every tour has (palette key `violet`, D382); there is no per-viewer override. An unknown key from a newer server draws as violet too. */
val TOUR_COLOUR: Key = Key.VIOLET

/** The catalog key of a swatch's name; a key the app does not know is named (and drawn) as graphite. */
fun colourNameKey(key: Key): String = when (key) {
    Key.BLUE -> K.COLOUR_NAME_BLUE
    Key.TEAL -> K.COLOUR_NAME_TEAL
    Key.VIOLET -> K.COLOUR_NAME_VIOLET
    Key.ORANGE -> K.COLOUR_NAME_ORANGE
    Key.BERRY -> K.COLOUR_NAME_BERRY
    else -> K.COLOUR_NAME_GRAPHITE
}

/** The colour window while it is open: [inherited] is what "default" gives (null while unknown). */
data class ColourOpen(val inherited: Key? = null)
