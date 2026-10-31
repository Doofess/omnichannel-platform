package dev.omni.pilot.account

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.AppointmentColourSource
import dev.omni.pilot.api.model.AppointmentTypeKind
import dev.omni.pilot.api.model.TypeColour
import dev.omni.pilot.appointments.ColourDot
import dev.omni.pilot.appointments.ColourWindow
import dev.omni.pilot.appointments.colourNameKey
import dev.omni.pilot.appointments.defaultColourKey
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.launch

private fun typeName(t: TypeColour, lang: Lang): String = if (lang == Lang.en) t.name_en ?: t.name_he else t.name_he

/**
 * One row per appointment type with the viewer's colour; a tap opens the colour window. Tags: `appointment-colours`,
 * `colours-back`, `colours-error`, `colours-retry`, `colours-loading`, `type-colour-<typeId>`, `type-colour-dot-<typeId>`.
 */
@Composable
fun AppointmentColoursScreen(vm: AppointmentColoursViewModel, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val state by vm.state.collectAsState()
    val ctx = LocalStrings.current
    val c = LocalOmniColors.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(vm) { vm.load() }

    Screen(title = str(K.COLOURS_TITLE), modifier = modifier.testTag("appointment-colours")) {
        OmniButton(str(K.COMMON_BACK), onClick = onBack, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("colours-back"))
        MutedText(str(K.COLOURS_HINT))
        state.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("colours-error")) }
        if (state.readFailed) {
            // A failed read, the first or a reload after a pick, can be tried again; the list on show stays.
            OmniButton(str(K.COMMON_RETRY), onClick = { scope.launch { vm.load() } }, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("colours-retry"))
        }
        if (!state.loaded && !state.readFailed) MutedText(str(K.COMMON_LOADING), Modifier.testTag("colours-loading"))
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            for (t in state.types) {
                val id = t.appointment_type_id
                Row(
                    Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp)
                        .clickable(role = Role.Button) { vm.open(id) }.padding(horizontal = 4.dp).testTag("type-colour-$id"),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    ColourDot(t.colour.key, "type-colour-dot-$id")
                    Text(typeName(t, ctx.lang), color = c.text, modifier = Modifier.weight(1f))
                    MutedText(str(colourNameKey(t.colour.key)))
                }
            }
        }
    }
    state.open?.let { t ->
        ColourWindow(
            title = str(K.COLOUR_TYPE_SHEET_TITLE),
            selected = if (t.colour.source == AppointmentColourSource.TYPE) t.colour.key else null,
            inherited = defaultColourKey(AppointmentTypeKind(t.kind.value)),
            onPick = { vm.pick(it) },
            onDismiss = vm::close,
        )
    }
}
