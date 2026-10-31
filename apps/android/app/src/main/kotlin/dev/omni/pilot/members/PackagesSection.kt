package dev.omni.pilot.members

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.MemberCredit
import dev.omni.pilot.api.model.Package
import dev.omni.pilot.calendar.longDate
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniCard
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.LocalDate

/** The package kinds in the order the blocks show. */
private val KINDS = listOf("personal", "couples", "counselling")

private fun creditOf(member: Member, kind: String): MemberCredit? = when (kind) {
    "personal" -> member.credit
    "couples" -> member.couples_credit
    else -> member.counselling_credit
}

private fun kindTitle(kind: String) = when (kind) {
    "personal" -> K.PACKAGE_KIND_PERSONAL
    "couples" -> K.PACKAGE_KIND_COUPLES
    else -> K.PACKAGE_KIND_COUNSELLING
}

/**
 * The member's packages, one card per kind whose credit the viewer may read (port of `PackagesSection.tsx`, D244): the
 * member leaves a kind's credit null when the viewer may not see it, so a receptionist sees counselling only and a trainer
 * no counselling. Shows nothing when every credit is null. [packages] is null until read. "Add" is offered for the kinds
 * in [MemberGates.canAdd]; the couples block has none (couples are added from the personal one); "Extend" is the manager's.
 * Tags: `section-credit`, `package-block-<kind>`, `package-left-<kind>`, `package-expired-unused-<kind>`,
 * `package-empty-<kind>`, `package-row-<id>`, `package-row-text-<id>`, `package-expired-<id>`, `package-extend-<id>`,
 * `package-add-<kind>`; `package-block-other` and `package-other-title` list a kind the app does not know.
 */
@Composable
fun PackagesSection(
    member: Member,
    packages: List<Package>?,
    gates: MemberGates,
    onAdd: (String) -> Unit,
    onExtend: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val shown = KINDS.filter { creditOf(member, it) != null }
    if (shown.isEmpty()) return
    Column(modifier.fillMaxWidth().testTag("section-credit"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        for (kind in shown) {
            val credit = creditOf(member, kind) ?: continue
            Block(kind, credit, packages?.filter { it.kind.value == kind }, gates, onAdd, onExtend)
        }
        // A kind this app does not know yet (an installed app is older than the API, D119) is listed, not dropped.
        val other = packages?.filter { it.kind.value !in KINDS }.orEmpty()
        if (other.isNotEmpty()) OtherBlock(other, gates, onExtend)
    }
}

@Composable
private fun OtherBlock(rows: List<Package>, gates: MemberGates, onExtend: (String) -> Unit) {
    val c = LocalOmniColors.current
    OmniCard(onClick = null, modifier = Modifier.fillMaxWidth().testTag("package-block-other")) {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                str(K.PACKAGE_KIND_OTHER), color = c.text, style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.semantics { heading() }.testTag("package-other-title"),
            )
            for (p in rows) PackageRow(p, gates.canExtend, onExtend)
        }
    }
}

@Composable
private fun Block(
    kind: String,
    credit: MemberCredit,
    rows: List<Package>?,
    gates: MemberGates,
    onAdd: (String) -> Unit,
    onExtend: (String) -> Unit,
) {
    val c = LocalOmniColors.current
    OmniCard(onClick = null, modifier = Modifier.fillMaxWidth().testTag("package-block-$kind")) {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                str(kindTitle(kind)), color = c.text, style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.semantics { heading() },
            )
            Text(str(K.PACKAGES_LEFT, "n" to credit.available), color = c.text, modifier = Modifier.testTag("package-left-$kind"))
            if (credit.expired_unused > 0) {
                MutedText(str(K.PACKAGES_EXPIRED_UNUSED, "n" to credit.expired_unused), Modifier.testTag("package-expired-unused-$kind"))
            }
            if (rows != null && rows.isEmpty()) MutedText(str(K.PACKAGES_EMPTY), Modifier.testTag("package-empty-$kind"))
            for (p in rows.orEmpty()) PackageRow(p, gates.canExtend, onExtend)
            if (kind in gates.canAdd) {
                OmniButton(str(K.PACKAGES_ADD), onClick = { onAdd(kind) }, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("package-add-$kind"))
            }
        }
    }
}

@Composable
private fun PackageRow(p: Package, canExtend: Boolean, onExtend: (String) -> Unit) {
    val c = LocalOmniColors.current
    val expiry = p.expires_on?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
    Column(Modifier.fillMaxWidth().testTag("package-row-${p.id}"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(
            if (expiry != null) str(K.PACKAGES_ROW, "used" to p.used, "count" to p.count, "date" to longDate(expiry))
            else str(K.PACKAGES_ROW_NO_EXPIRY, "used" to p.used, "count" to p.count),
            color = c.text, modifier = Modifier.testTag("package-row-text-${p.id}"),
        )
        if (p.expired_now) Text(str(K.PACKAGES_EXPIRED_TAG), color = c.danger, modifier = Modifier.testTag("package-expired-${p.id}"))
        if (canExtend && p.expires_on != null) {
            OmniButton(str(K.PACKAGES_EXTEND), onClick = { onExtend(p.id) }, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("package-extend-${p.id}"))
        }
    }
}

/**
 * The add or extend window that [vm] holds open, shown over the page whatever the page itself shows: a refresh that fails
 * and swaps the page for its error banner leaves the window and its input alone. The extend window closes once a reload
 * no longer has its package.
 */
@Composable
fun PackageWindows(vm: MemberPageViewModel) {
    val window by vm.packageWindow.collectAsState()
    val state by vm.state.collectAsState()
    when (val w = window) {
        is PackageWindow.Add -> {
            val member = state.member
            if (member != null) AddPackageDialog(w.model, member, onDone = vm::closePackageWindow, onDismiss = vm::closePackageWindow)
        }
        is PackageWindow.Extend -> {
            // Reading state.packages here is what makes this recompose on every reload; the model finds its package by id.
            val gone = state.packages == null || w.model.gone
            LaunchedEffect(gone) { if (gone) vm.closePackageWindow() }
            if (!gone) ExtendExpiryDialog(w.model, onDone = vm::closePackageWindow, onDismiss = vm::closePackageWindow)
        }
        is PackageWindow.Reassign -> {
            val member = state.member
            if (member != null) ReassignDialog(w.model, member, onDone = vm::closePackageWindow, onDismiss = vm::closePackageWindow)
        }
        is PackageWindow.Consultant -> ConsultantDialog(w.model, onDone = vm::closePackageWindow, onDismiss = vm::closePackageWindow)
        is PackageWindow.Answer -> {
            // The model reads the page's member, so reading state.member here recomposes on every reload.
            val member = state.member
            val gone = member == null || w.model.gone
            LaunchedEffect(gone) { if (gone) vm.closePackageWindow() }
            if (!gone && member != null) RequestAnswerDialog(w.model, member, onDone = vm::closePackageWindow, onDismiss = vm::closePackageWindow)
        }
        is PackageWindow.Unlink -> {
            val member = state.member
            val gone = member == null || w.model.gone
            LaunchedEffect(gone) { if (gone) vm.closePackageWindow() }
            if (!gone && member != null) UnlinkDialog(w.model, member, onDone = vm::closePackageWindow, onDismiss = vm::closePackageWindow)
        }
        is PackageWindow.Stop -> {
            // The model reads the page's series list, so reading state.standing here recomposes on every reload.
            val standing = state.standing
            val gone = standing == null || w.model.gone
            LaunchedEffect(gone) { if (gone) vm.closePackageWindow() }
            if (!gone) StopSeriesDialog(w.model, onDone = vm::closePackageWindow, onDismiss = vm::closePackageWindow)
        }
        null -> {}
    }
}
