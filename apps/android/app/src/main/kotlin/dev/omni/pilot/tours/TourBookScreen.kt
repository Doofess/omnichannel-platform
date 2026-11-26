package dev.omni.pilot.tours

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import dev.omni.pilot.api.model.Tour
import dev.omni.pilot.appointments.staff.TOUR_TYPE_ID
import dev.omni.pilot.appointments.typeName
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.DropdownOption
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniDropdown
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.RequiredLabel
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.LocalDate
import kotlinx.coroutines.launch

/**
 * New tour: the type field first (Tour; another type hands over to the booking form, [onType]), the giver under it for a
 * role that books any tour (Book waits for one), then the guest's name and phone, then the day and the five-minute
 * time with the booked range in large type and a Now button. A taken slot
 * offers "Book at hh:mm" for the giver's next free start in one press, or says that no time is free that day.
 * Tags: `tour-book-screen`, `tour-name`, `tour-phone`, `tour-day`, `tour-range`, `tour-earlier`, `tour-later`, `tour-now`,
 * `book-type`, `book-type-<id>`, `tour-giver`, `tour-giver-<id>`, `tour-error`, `tour-next-free`, `tour-no-free`, `tour-book`. [onDone] gets the booked tour.
 */
@Composable
fun TourBookScreen(vm: TourBookViewModel, onDone: (Tour) -> Unit, onType: (typeId: String, day: LocalDate) -> Unit, modifier: Modifier = Modifier) {
    val state by vm.state.collectAsState()
    val ctx = LocalStrings.current
    val c = LocalOmniColors.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(vm) { vm.start() }
    LaunchedEffect(state.created) { state.created?.let(onDone) }

    Screen(title = null, modifier = modifier.testTag("tour-book-screen")) {
        Text(str(K.TOURS_NEW_TITLE), style = MaterialTheme.typography.headlineSmall, color = c.text, modifier = Modifier.semantics { heading() })
        val error = state.error
        val noFree = error == "SLOT_UNAVAILABLE" && state.nextFree == null
        if (noFree) {
            Banner(str(K.TOURS_NO_FREE_TIME), tone = BannerTone.Danger, modifier = Modifier.testTag("tour-no-free"))
        } else if (error != null) {
            Banner(resolveError(error, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("tour-error"))
        }
        state.nextFree?.let { next ->
            OmniButton(
                str(K.TOURS_BOOK_AT, "time" to JerusalemTime.formatTime(next)),
                onClick = { scope.launch { vm.bookAtNextFree() } },
                busy = state.busy,
                modifier = Modifier.testTag("tour-next-free"),
            )
        }
        val lang = ctx.lang
        // The same order as the booking form's type field: the session types, then Tour.
        val typeOptions = state.types.map { DropdownOption(it.id, typeName(lang, it.name_he, it.name_en)) } +
            DropdownOption(TOUR_TYPE_ID, str(K.TOURS_LABEL))
        OmniDropdown(
            label = str(K.APPOINTMENTS_TYPE_LABEL),
            options = typeOptions,
            selected = TOUR_TYPE_ID,
            onPick = { id -> if (id != TOUR_TYPE_ID) onType(id, state.slot.day) },
            tag = "book-type",
        )
        if (vm.offersGiverPicker) {
            OmniDropdown(
                label = str(K.APPOINTMENTS_STAFF_LABEL),
                options = state.givers.map { g -> DropdownOption(g.staff_id, g.display_name, if (g.free == false) str(K.TOURS_GIVER_BUSY) else null) },
                selected = state.giverId,
                onPick = { id -> scope.launch { vm.pickGiver(id) } },
                tag = "tour-giver",
                required = true,
            )
        }
        OmniTextField(
            value = state.name,
            onValueChange = vm::setName,
            label = str(K.TOURS_GUEST_NAME),
            error = if (state.nameMissing) str(K.DETAILS_REQUIRED) else null,
            maxLength = TOUR_NAME_MAX,
            modifier = Modifier.testTag("tour-name"),
            required = true,
        )
        OmniTextField(
            value = state.phone,
            onValueChange = vm::setPhone,
            label = str(K.TOURS_GUEST_PHONE),
            keyboard = KeyboardType.Phone,
            ltr = true,
            error = state.phoneError?.let { resolveError(it, ctx) },
            modifier = Modifier.testTag("tour-phone"),
            required = true,
        )
        TourTimeFields(slot = state.slot, onDay = vm::setDay, onStep = vm::step, onNow = vm::now)
        OmniButton(
            str(K.TOURS_BOOK), onClick = { scope.launch { vm.submit() } }, busy = state.busy,
            enabled = !vm.offersGiverPicker || state.giverId != null, modifier = Modifier.testTag("tour-book"))
    }
}
