package dev.omni.pilot.onboarding

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.omni.pilot.account.roleKey
import dev.omni.pilot.gate.BranchOption
import dev.omni.pilot.gate.BranchOptionState
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniCard
import dev.omni.pilot.ui.RoleLine
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * Which branch to work in, for a person who is listed at several (D508): one card per branch, the usable ones first.
 * A usable branch opens on a tap ([onChoose]); one the person was signed out of asks for a new code ([onSendCode]); one whose
 * staff access is off is greyed and does nothing. [loading] and [failed] describe the account read behind the list, and
 * [onSignOut] adds Sign out when the screen is the only way out (after a sign-in; Settings already has its own); [notice] is an
 * error text shown above the rows.
 */
@Composable
fun BranchChooserScreen(
    options: List<BranchOption>,
    loading: Boolean,
    failed: Boolean,
    onChoose: (branchId: String) -> Unit,
    onSendCode: (branchId: String) -> Unit,
    onRetry: () -> Unit,
    onSignOut: (() -> Unit)?,
    modifier: Modifier = Modifier,
    notice: String? = null,
) {
    Screen(title = str(K.BRANCH_CHOOSE_TITLE), modifier = modifier, icon = AppIcons.MapPin) {
        // An answer the screen's flow wants to say (a code that could not be sent), in the phone screen's error style.
        if (notice != null) Banner(notice, tone = BannerTone.Danger, modifier = Modifier.testTag("chooser-notice"))
        if (loading) MutedText(str(K.COMMON_LOADING), Modifier.testTag("chooser-loading"))
        if (failed) {
            Banner(str(K.AUTH_LOAD_FAILED), tone = BannerTone.Danger, modifier = Modifier.testTag("chooser-error"))
            OmniButton(str(K.COMMON_RETRY), onClick = onRetry, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("chooser-retry"))
        }
        for (option in options) {
            when (option.state) {
                BranchOptionState.Usable -> UsableRow(option, onChoose)
                BranchOptionState.SignedOut -> SignedOutRow(option, onSendCode)
                BranchOptionState.AccessOff -> AccessOffRow(option)
            }
        }
        if (onSignOut != null) {
            OmniButton(str(K.ACCOUNT_SIGN_OUT), onClick = onSignOut, variant = ButtonVariant.Quiet, modifier = Modifier.testTag("chooser-sign-out"))
        }
    }
}

/** The branch name in the reader language, the other one when that one is missing; null when it has neither. */
internal fun branchNameFor(option: BranchOption, lang: Lang): String? =
    (if (lang == Lang.he) option.nameHe ?: option.nameEn else option.nameEn ?: option.nameHe)?.takeIf { it.isNotBlank() }

@Composable
private fun branchLabel(option: BranchOption): String = branchNameFor(option, LocalStrings.current.lang).orEmpty()

@Composable
private fun RowText(option: BranchOption, nameColour: androidx.compose.ui.graphics.Color, lines: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(branchLabel(option), color = nameColour, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        lines()
    }
}

@Composable
private fun UsableRow(option: BranchOption, onChoose: (String) -> Unit) {
    val c = LocalOmniColors.current
    OmniCard(onClick = { onChoose(option.branchId) }, modifier = Modifier.fillMaxWidth().testTag("chooser-row-${option.branchId}")) {
        RowText(option, c.text) {
            val roles = option.roles.map { it.wire to str(roleKey(it)) }
            if (roles.isNotEmpty()) RoleLine(roles, c.muted, MaterialTheme.typography.bodyMedium, separator = " • ", merge = false)
        }
    }
}

@Composable
private fun SignedOutRow(option: BranchOption, onSendCode: (String) -> Unit) {
    val c = LocalOmniColors.current
    OmniCard(onClick = null, modifier = Modifier.fillMaxWidth().testTag("chooser-row-${option.branchId}")) {
        RowText(option, c.text) {
            // The same words the sign-in screen gives a person a manager signed out (S03).
            MutedText(dev.omni.pilot.strings.Strings.errorMessage("BRANCH_SIGNED_OUT", LocalStrings.current).orEmpty())
            OmniButton(str(K.PHONE_SEND), onClick = { onSendCode(option.branchId) }, modifier = Modifier.testTag("chooser-send-${option.branchId}"))
        }
    }
}

@Composable
private fun AccessOffRow(option: BranchOption) {
    val c = LocalOmniColors.current
    OmniCard(
        onClick = null,
        modifier = Modifier.fillMaxWidth().testTag("chooser-row-${option.branchId}").semantics(mergeDescendants = true) {},
    ) {
        // Greyed: the muted colour for the name too, no tap, no button.
        RowText(option, c.muted) { MutedText(str(K.AUTH_SESSION_ENDED_ACCESS_OFF)) }
    }
}
