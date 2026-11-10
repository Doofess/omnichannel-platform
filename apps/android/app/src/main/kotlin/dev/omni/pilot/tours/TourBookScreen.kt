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
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.launch

/**
 * New tour: the guest's name and phone first (the keyboard opens on them in a walk-in), then the day and the five-minute
 * time with the booked range in large type and a Now button, then the giver for a role that books any tour. A taken slot
 * offers "Book at hh:mm" for the giver's next free start in one press, or says that no time is free that day.
 * Tags: `tour-book-screen`, `tour-name`, `tour-phone`, `tour-day`, `tour-range`, `tour-earlier`, `tour-later`, `tour-now`,
 * `tour-giver-<id>`, `tour-error`, `tour-next-free`, `tour-no-free`, `tour-book`, `tour-back`. [onDone] gets the booked tour.
 */
@Composable
fun TourBookScreen(vm: TourBookViewModel, onDone: (Tour) -> Unit, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val state by vm.state.collectAsState()
    val ctx = LocalStrings.current
    val c = LocalOmniColors.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(vm) { vm.start() }
    LaunchedEffect(state.created) { state.created?.let(onDone) }

    Screen(title = null, modifier = modifier.testTag("tour-book-screen")) {
        OmniButton(str(K.COMMON_BACK), onClick = onBack, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("tour-back"))
        Text(str(K.TOURS_NEW), style = MaterialTheme.typography.headlineSmall, color = c.text, modifier = Modifier.semantics { heading() })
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
        OmniTextField(
            value = state.name,
            onValueChange = vm::setName,
            label = str(K.TOURS_GUEST_NAME),
            error = if (state.nameMissing) str(K.COMMON_REASON_REQUIRED) else null,
            maxLength = TOUR_NAME_MAX,
            modifier = Modifier.testTag("tour-name"),
        )
        OmniTextField(
            value = state.phone,
            onValueChange = vm::setPhone,
            label = str(K.TOURS_GUEST_PHONE),
            keyboard = KeyboardType.Phone,
            ltr = true,
            error = state.phoneError?.let { resolveError(it, ctx) },
            modifier = Modifier.testTag("tour-phone"),
        )
        TourTimeFields(slot = state.slot, onDay = vm::setDay, onStep = vm::step, onNow = vm::now)
        if (vm.offersGiverPicker && state.givers.isNotEmpty()) {
            TourGiverChips(state.givers, state.giverId, onPick = { id -> scope.launch { vm.pickGiver(id) } })
        }
        OmniButton(str(K.TOURS_BOOK), onClick = { scope.launch { vm.submit() } }, busy = state.busy, modifier = Modifier.testTag("tour-book"))
    }
}
