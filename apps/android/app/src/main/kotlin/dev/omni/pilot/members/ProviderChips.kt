package dev.omni.pilot.members

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.Provider

/** A wrapping row of pick chips (each at least 48 dp tall) for [providers]; the chip tags are `<tagPrefix>-<id>`. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ProviderChips(
    providers: List<Provider>,
    selected: String?,
    onPick: (String) -> Unit,
    tagPrefix: String,
    modifier: Modifier = Modifier,
) {
    FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (p in providers) ChoiceChip(p.display_name, p.id == selected, "$tagPrefix-${p.id}") { onPick(p.id) }
    }
}
